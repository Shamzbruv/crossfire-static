// Background work, once a minute. Every job claims its rows in the database, so
// running two copies of the server never does the same thing twice.
import { DateTime } from 'luxon';
import { config } from './config.js';
import { server, must } from './supabase.js';
import { expand } from './recurrence.js';
import { queueEmail, sendQueuedEmails } from './mail.js';
import { invalidate } from './site-data.js';

async function publishScheduled() {
  if (await must(server.rpc('publish_due_sections')) > 0) invalidate();
}

async function followUps() {
  const due = await must(server.rpc('claim_due_follow_ups'));
  for (const task of due.filter((t) => t.assigned_to)) {
    const person = await must(server.from('profiles').select('email,full_name,status').eq('id', task.assigned_to).maybeSingle());
    if (person?.status !== 'active') continue;
    const link = task.membership_id ? `/membership/${task.membership_id}` : task.visitor_id ? `/visitors/${task.visitor_id}` : `/messages/${task.message_id}`;
    await must(server.from('notifications').insert({ profile_id: task.assigned_to, title: `Follow-up due: ${task.title}`, link }));
    await queueEmail('follow_up_due', person.email, { name: person.full_name, title: task.title }, `${config.publicUrl}/admin#${link}`);
  }
}

async function eventReminders() {
  const events = await must(server.from('events').select('*,exceptions:event_exceptions(*)').eq('status', 'published').eq('reminder_enabled', true));
  if (!events.length) return;
  const settings = Object.fromEntries((await must(server.from('site_settings').select('key,value').in('key', ['timezone', 'reminder_hours']))).map((s) => [s.key, s.value]));
  const zone = settings.timezone; const now = DateTime.now().setZone(zone);
  const soon = expand(events, now.toISO(), now.plus({ hours: Number(settings.reminder_hours) || 24 }).toISO(), zone).filter((o) => !o.cancelled && DateTime.fromISO(o.start) > now);
  for (const o of soon) {
    const { error } = await server.from('event_reminders_sent').insert({ event_id: o.event.id, occurs_at: o.start });
    if (error?.code === '23505') continue; // already sent
    if (error) throw new Error(error.message);
    const start = DateTime.fromISO(o.start, { zone });
    const visitors = await must(server.from('visitor_enquiries').select('email').eq('visit_date', start.toISODate()).in('status', ['new', 'contacted', 'confirmed']));
    const people = new Set([...o.event.reminder_emails, ...visitors.map((v) => v.email)].map((e) => e.toLowerCase()));
    const when = `on ${start.toFormat('cccc, LLLL d')}${o.event.all_day ? '' : ` at ${start.toFormat('h:mm a')}`}`;
    for (const email of people) await queueEmail('event_reminder', email, { event: o.event.title, when, location: o.event.location ? ` at ${o.event.location}` : '' });
  }
}

let current = null;
let again = false;
/** Runs every job. If one round is under way, another follows it, so nothing waits a full minute. */
export function tick() {
  if (!config.configured) return Promise.resolve();
  if (current) { again = true; return current; }
  current = (async () => {
    do {
      again = false;
      for (const job of [publishScheduled, followUps, eventReminders, sendQueuedEmails]) {
        try { await job(); } catch (error) { console.error(`${job.name} failed:`, error.message); }
      }
    } while (again);
    current = null;
  })();
  return current;
}
export function startWorker() { setTimeout(tick, 5000).unref(); setInterval(tick, 60_000).unref(); }
