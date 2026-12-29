import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { config } from './config.js';
import { server, must } from './supabase.js';
import { publicEvents, publicGallery } from './site-data.js';
import { queueEmail, reportFailure, staffRecipients } from './mail.js';
import { tick } from './worker.js';
import { clientIp } from './http.js';

export const publicRoutes = express.Router();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

publicRoutes.get('/events', async (req, res) => {
  const q = z.object({ from: day, to: day }).safeParse(req.query);
  const from = q.success && DateTime.fromISO(q.data.from); const to = q.success && DateTime.fromISO(q.data.to);
  if (!q.success || !from.isValid || !to.isValid || to < from || to.diff(from, 'days').days > 100) return res.status(400).json({ error: 'Choose a range of up to 100 days.' });
  res.set('Cache-Control', 'public, max-age=30').json({ events: await publicEvents(q.data.from, q.data.to) });
});
publicRoutes.get('/gallery', async (_req, res) => res.set('Cache-Control', 'public, max-age=30').json({ albums: await publicGallery() }));

// ---- Forms
const formLimit = rateLimit({ windowMs: 15 * 60_000, limit: 6, keyGenerator: clientIp, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { error: 'That is a lot of messages in a short time. Please wait a few minutes and try again.' } });
const line = (max, min = 0) => z.string().trim().min(min).max(max).transform((s) => s.replace(/[\r\n]+/g, ' '));
const body = (max, min = 0) => z.string().trim().min(min).max(max);
const email = z.string().trim().toLowerCase().max(200).pipe(z.email());
const consent = z.literal('on');
const optional = (s) => s.optional().default('');

const forms = {
  visit: {
    table: 'visitor_enquiries', setting: 'notify_visitors', perm: 'visitors', path: 'visitors', acknowledge: 'visitor_confirmation', notify: 'visitor_notification',
    message: 'Thank you! We look forward to welcoming you. A confirmation is on its way to your email.',
    schema: z.object({ full_name: line(120, 2), email, phone: optional(line(40)), visit_date: z.union([day, z.literal('')]).optional(), guests: z.coerce.number().int().min(1).max(100), questions: optional(body(2000)), consent }),
    row: ({ consent: _c, visit_date, ...v }) => ({ ...v, visit_date: visit_date || null, consent_at: new Date().toISOString() }),
    data: (r) => ({ name: r.full_name, guests: r.guests, visit_date: r.visit_date ? ` on ${DateTime.fromISO(r.visit_date).toFormat('cccc, LLLL d')}` : '' }),
  },
  membership: {
    table: 'membership_applications', setting: 'notify_membership', perm: 'membership', path: 'membership', acknowledge: 'membership_acknowledgement', notify: 'membership_notification',
    message: 'Thank you! We have received your request and will contact you soon.',
    schema: z.object({ full_name: line(120, 2), email, phone: line(40, 7), preferred_contact: z.enum(['email', 'phone', 'text']), visited_before: z.enum(['yes', 'no']).optional(),
      reason: optional(body(2000)), ministry_interests: z.array(line(60)).max(12).optional().default([]), additional_info: optional(body(2000)), consent }),
    row: ({ consent: _c, visited_before, ...v }) => ({ ...v, visited_before: visited_before ? visited_before === 'yes' : null, consent_at: new Date().toISOString() }),
    data: (r) => ({ name: r.full_name }),
  },
  ...Object.fromEntries([['contact', 'message'], ['prayer', 'prayer request']].map(([kind, label]) => [kind, {
    table: 'contact_messages', setting: 'notify_messages', perm: 'messages', path: 'messages', acknowledge: 'message_acknowledgement', notify: 'message_notification',
    message: kind === 'prayer' ? 'Thank you. We have received your request and will be praying with you.' : 'Thank you! We have received your message and will reply soon.',
    schema: kind === 'prayer' ? z.object({ full_name: line(120, 2), email, message: body(4000, 10) })
      : z.object({ first: line(60, 1), last: line(60, 1), email, phone: optional(line(40)), subject: line(200, 1), message: body(4000, 2) }),
    row: ({ first, last, ...v }) => ({ ...v, ...(first ? { full_name: `${first} ${last}` } : {}), kind }),
    data: (r) => ({ name: r.full_name, kind: label }),
  }])),
};

for (const [name, form] of Object.entries(forms)) {
  publicRoutes.post(`/${name}`, formLimit, async (req, res) => {
    // Robots fill in the hidden field or submit instantly. Pretend it worked.
    if (req.body?.website || !(Number(req.body?.elapsed) > 1500)) return res.json({ message: form.message });
    const parsed = form.schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please check the form: some details are missing or not valid.', fields: parsed.error.issues.map((i) => i.path.join('.')) });
    let saved;
    try {
      saved = await must(server.from(form.table).insert(form.row(parsed.data)).select().single());
    } catch (error) {
      console.error(`${name} form could not be saved:`, error.message);
      return res.status(503).json({ error: 'We could not save this just now. Please try again shortly, or email crossfireworshipcenter@gmail.com.' });
    }
    // The request is safe. Email trouble must not make it look as if it failed.
    try {
      const data = form.data(saved);
      await queueEmail(form.acknowledge, saved.email, data);
      for (const to of await staffRecipients(form.setting, form.perm)) await queueEmail(form.notify, to, data, `${config.publicUrl}/admin#/${form.path}/${saved.id}`);
      tick();
    } catch (error) { console.error(`${name} form emails could not be queued:`, error.message); }
    res.status(201).json({ message: form.message });
  });
}

// ---- Delivery reports from Resend (signed, so nobody else can send them)
export const resendWebhook = [express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
  const id = req.get('svix-id'); const time = req.get('svix-timestamp'); const signatures = req.get('svix-signature') || '';
  if (!config.resendWebhookSecret || !id || Math.abs(Date.now() / 1000 - Number(time)) > 300 || !Number(time)) return res.sendStatus(401);
  const expected = createHmac('sha256', Buffer.from(config.resendWebhookSecret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${time}.${req.body}`).digest();
  const valid = signatures.split(' ').some((s) => { const given = Buffer.from(s.split(',')[1] || '', 'base64'); return given.length === expected.length && timingSafeEqual(given, expected); });
  if (!valid) return res.sendStatus(401);
  const event = JSON.parse(req.body);
  const status = { 'email.delivered': 'delivered', 'email.bounced': 'bounced', 'email.complained': 'complained', 'email.failed': 'failed' }[event.type];
  if (status && event.data?.email_id) {
    const rows = await must(server.from('email_logs').update({ status, ...(status === 'delivered' ? {} : { error: event.data.bounce?.message || `Resend reported: ${status}` }) }).eq('provider_id', event.data.email_id).select('id'));
    if (rows.length && status !== 'delivered') await reportFailure();
  }
  res.sendStatus(204);
}];
