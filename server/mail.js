// Email: everything is written to email_logs first and sent from there, so a
// form never fails because the email provider is down.
import { config } from './config.js';
import { server, must } from './supabase.js';

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fillIn = (t, data) => t.replace(/\{\{(\w+)\}\}/g, (_, k) => String(data[k] ?? ''));

export async function queueEmail(template, recipient, data = {}, link = null) {
  await must(server.from('email_logs').insert({ template_key: template, recipient, data, link }));
}

/** Who is told about a new request: the chosen addresses, or everyone with access. */
export async function staffRecipients(settingKey, perm) {
  const [setting, profiles] = await Promise.all([
    must(server.from('site_settings').select('value').eq('key', settingKey).maybeSingle()),
    must(server.from('profiles').select('email,roles(permissions)').eq('status', 'active')),
  ]);
  if (setting?.value?.length) return setting.value;
  return profiles.filter((p) => p.roles.permissions.includes(perm)).map((p) => p.email);
}

export function renderEmail(template, data, link) {
  const subject = fillIn(template.subject, data).replace(/\s+/g, ' ').trim();
  const heading = fillIn(template.heading, data);
  const body = fillIn(template.body, data);
  const button = link && template.button_label ? { label: template.button_label, link } : null;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#173262;padding:20px 28px;color:#ffffff;font-size:18px;font-weight:bold">Crossfire Worship Center</td></tr>
<tr><td style="height:4px;background:#d09a2a;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:22px;color:#173262">${esc(heading)}</h1>
${body.split(/\n\s*\n/).map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6">${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
${button ? `<p style="margin:24px 0"><a href="${esc(button.link)}" style="display:inline-block;background:#d09a2a;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 24px;border-radius:999px">${esc(button.label)}</a></p>
<p style="margin:0;font-size:13px;color:#64748b;word-break:break-all">If the button does not work, open this link: ${esc(button.link)}</p>` : ''}
</td></tr>
<tr><td style="padding:18px 28px;background:#f8fafc;font-size:12px;color:#64748b">Crossfire Worship Center · 13010 8th Street, Bowie, MD 20720</td></tr>
</table></td></tr></table></body></html>`;
  const text = `${heading}\n\n${body}${button ? `\n\n${button.label}: ${button.link}` : ''}\n\nCrossfire Worship Center\n13010 8th Street, Bowie, MD 20720`;
  return { subject, html, text };
}

async function send(row, template, replyTo) {
  const mail = renderEmail(template, row.data, row.link);
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${config.resendKey}`, 'content-type': 'application/json', 'Idempotency-Key': row.id },
    body: JSON.stringify({ from: config.mailFrom, to: [row.recipient], reply_to: replyTo || undefined, ...mail }),
  });
  const result = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(result.message || `Resend answered ${r.status}`), { permanent: r.status >= 400 && r.status < 500 && ![408, 409, 429].includes(r.status) });
  return { id: result.id, subject: mail.subject };
}

const MAX_ATTEMPTS = 5;
export async function sendQueuedEmails() {
  if (!config.resendKey) return;
  // Never surprise people with old mail, for example the first time Resend is connected.
  await must(server.from('email_logs').update({ status: 'failed', link: null, error: 'Not sent: it waited more than 24 hours.' })
    .in('status', ['queued', 'sending']).lt('created_at', new Date(Date.now() - 86400e3).toISOString()));
  const rows = await must(server.rpc('claim_emails', { p_limit: 10 }));
  if (!rows.length) return;
  const [templates, setting] = await Promise.all([
    must(server.from('email_templates').select('*')),
    must(server.from('site_settings').select('value').eq('key', 'reply_to').maybeSingle()),
  ]);
  for (const row of rows) {
    const template = templates.find((t) => t.key === row.template_key);
    try {
      const sent = await send(row, template, setting?.value);
      await must(server.from('email_logs').update({ status: 'sent', provider_id: sent.id, subject: sent.subject, sent_at: new Date().toISOString(), link: null, error: null }).eq('id', row.id));
    } catch (error) {
      const final = error.permanent || row.attempts >= MAX_ATTEMPTS;
      await must(server.from('email_logs').update({ status: final ? 'failed' : 'queued', error: error.message.slice(0, 500),
        next_attempt_at: new Date(Date.now() + 60e3 * 4 ** row.attempts).toISOString(), ...(final ? { link: null } : {}) }).eq('id', row.id));
      if (final) await reportFailure();
    }
    await new Promise((r) => setTimeout(r, 550)); // Resend allows two requests a second
  }
}

export async function reportFailure() {
  const people = await must(server.from('profiles').select('id,roles(permissions)').eq('status', 'active'));
  const rows = people.filter((p) => p.roles.permissions.includes('communications'))
    .map((p) => ({ profile_id: p.id, title: 'An email could not be delivered', link: '/communications' }));
  if (rows.length) await must(server.from('notifications').insert(rows));
}
