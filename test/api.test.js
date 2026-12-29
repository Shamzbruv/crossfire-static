import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { base, browser, sql, stop } from './helpers.js';
import { config } from '../server/config.js';
import { tick } from '../server/worker.js';

const PASSWORD = 'correct-horse-battery';
const staff = {};
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.data).slice(0, 300)); return r.data; };

before(() => {
  sql(`delete from public.audit_logs; delete from public.events; delete from public.announcements; delete from public.content_sections; delete from public.gallery_items; delete from public.media_assets;
       delete from public.membership_applications; delete from public.visitor_enquiries; delete from public.contact_messages; delete from public.email_logs; delete from public.invitations;
       alter table public.profiles disable trigger guard; delete from auth.users; alter table public.profiles enable trigger guard;`);
});
after(stop);

test('first account: only with the setup token, and only once', async () => {
  const b = browser(); const me = { full_name: 'Super One', email: 'super@example.org', password: PASSWORD };
  assert.equal(ok(await b.get('/api/auth/setup')).needed, true);
  ok(await b.post('/api/auth/setup', { ...me, token: 'wrong' }), 403);
  ok(await b.post('/api/auth/setup', { ...me, token: 'local-setup-token' }));
  assert.equal(ok(await b.get('/api/auth/setup')).needed, false);
  ok(await b.post('/api/auth/setup', { ...me, email: 'other@example.org', token: 'local-setup-token' }), 403);
  assert.equal(sql('select count(*) from auth.users'), '1');
  ok(await b.post('/api/auth/login', { email: 'super@example.org', password: 'nope-nope-nope' }), 401);
  ok(await b.post('/api/auth/login', { email: 'super@example.org', password: PASSWORD }));
  assert.equal(ok(await b.get('/api/admin/me')).role, 'super_admin');
  staff.super = b;
});

test('invitations create accounts with the chosen role; links work once', async () => {
  for (const [key, role] of [['admin', 'church_admin'], ['editor', 'content_editor'], ['officer', 'membership_officer']]) {
    const { link } = ok(await staff.super.post('/api/admin/users/invite', { full_name: `The ${key}`, email: `${key}@Example.org`, role }), 201);
    const token = link.split('/accept/')[1]; const b = browser();
    assert.equal(ok(await b.post('/api/auth/invitation', { token })).email, `${key}@example.org`);
    ok(await b.post('/api/auth/accept', { token, password: 'short' }), 400);
    ok(await b.post('/api/auth/accept', { token, password: PASSWORD }));
    ok(await b.post('/api/auth/accept', { token, password: PASSWORD }), 410);
    ok(await b.post('/api/auth/login', { email: `${key}@example.org`, password: PASSWORD }));
    staff[key] = b;
  }
});

test('a church admin can invite staff but not other admins', async () => {
  ok(await staff.admin.post('/api/admin/users/invite', { full_name: 'New Editor', email: 'n@example.org', role: 'content_editor' }), 201);
  ok(await staff.admin.post('/api/admin/users/invite', { full_name: 'Sneaky', email: 's@example.org', role: 'super_admin' }), 403);
  const { profiles } = ok(await staff.admin.get('/api/admin/users'));
  const id = (e) => profiles.find((p) => p.email === e).id;
  ok(await staff.admin.patch(`/api/admin/users/${id('editor@example.org')}`, { role: 'church_admin' }), 403);
  ok(await staff.admin.patch(`/api/admin/users/${id('super@example.org')}`, { status: 'suspended' }), 403);
  ok(await staff.admin.patch(`/api/admin/users/${id('admin@example.org')}`, { role: 'super_admin' }), 403);
  ok(await staff.super.patch(`/api/admin/users/${id('super@example.org')}`, { status: 'suspended' }), 403);
  ok(await staff.editor.get('/api/admin/users'), 403);
});

test('each role reaches only its own modules', async () => {
  const table = { '/api/admin/content': 'super admin editor', '/api/admin/announcements': 'super admin editor', '/api/admin/albums': 'super admin editor', '/api/admin/events/categories': 'super admin editor',
    '/api/admin/membership': 'super admin officer', '/api/admin/visitors': 'super admin officer', '/api/admin/messages': 'super admin officer', '/api/admin/membership/export.csv': 'super admin officer',
    '/api/admin/emails': 'super admin', '/api/admin/templates': 'super admin', '/api/admin/users': 'super admin', '/api/admin/audit': 'super admin', '/api/admin/settings': 'super admin', '/api/admin/dashboard': 'super admin editor officer' };
  for (const [path, who] of Object.entries(table)) for (const [name, b] of Object.entries(staff)) assert.equal((await b.get(path)).status, who.split(' ').includes(name) ? 200 : 403, `${name} ${path}`);
  assert.equal((await browser().get('/api/admin/membership')).status, 401);
  assert.equal(ok(await staff.admin.get('/api/admin/settings')).integrations, null);
});

test('requests from other websites are refused', async () => {
  assert.equal((await staff.super.post('/api/admin/notifications/read', {}, { 'x-requested-with': '' })).status, 403);
});

const human = { elapsed: 5000 };
const applicant = { ...human, full_name: 'Mary Johnson', email: 'Mary@Example.com', phone: '301-555-0100', preferred_contact: 'phone', ministry_interests: ['Prayer'], consent: 'on' };
test('public forms save, acknowledge and notify', async () => {
  const b = browser();
  ok(await b.post('/api/public/visit', { ...human, full_name: 'Mary Johnson', email: 'mary@example.com', guests: '3', visit_date: '2027-01-03', consent: 'on' }), 201);
  ok(await b.post('/api/public/membership', applicant), 201);
  ok(await b.post('/api/public/prayer', { ...human, full_name: 'Sam Lee', email: 'sam@example.com', message: 'Please pray for my family.' }), 201);
  ok(await b.post('/api/public/contact', { ...human, first: 'Ann', last: 'Bee', email: 'ann@example.com', subject: 'Hello', message: 'A question' }), 201);
  assert.equal(sql("select count(*) from membership_applications m join visitor_enquiries v on v.id = m.visitor_id where m.status = 'pending'"), '1', 'linked to the earlier visit');
  assert.equal(sql("select count(*) from email_logs where recipient = 'mary@example.com'"), '2');
  assert.equal(sql("select string_agg(recipient, ',' order by recipient) from email_logs where template_key = 'membership_notification'"), 'admin@example.org,officer@example.org,super@example.org');
});
test('public forms refuse robots, bad input and floods', async () => {
  const b = browser(); const before = sql('select count(*) from membership_applications');
  ok(await b.post('/api/public/membership', { ...applicant, website: 'spam' })); ok(await b.post('/api/public/membership', { ...applicant, elapsed: 10 }));
  ok(await b.post('/api/public/membership', { ...applicant, consent: undefined }), 400); ok(await b.post('/api/public/membership', { ...applicant, email: 'no' }), 400);
  assert.equal(sql('select count(*) from membership_applications'), before);
  let last; for (let i = 0; i < 6; i++) last = await b.post('/api/public/membership', { ...applicant, email: 'no' });
  assert.equal(last.status, 429);
});

test('the public key alone can read and write nothing', async () => {
  const anon = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const tables = sql("select tablename from pg_tables where schemaname = 'public'").split('\n'); assert.ok(tables.length > 20);
  for (const t of tables) { const { data } = await anon.from(t).select('*').limit(1); assert.ok(!data?.length, `${t} is readable`); }
  assert.ok((await anon.from('contact_messages').insert({ kind: 'contact', full_name: 'x', email: 'x', message: 'x' })).error);
  for (const f of ['claim_emails', 'publish_due_sections', 'claim_due_follow_ups']) assert.ok((await anon.rpc(f)).error, f);
  assert.ok((await anon.rpc('create_first_admin', { p_id: crypto.randomUUID(), p_name: 'x', p_email: 'x' })).error);
  assert.ok((await anon.rpc('verify_server_key', { p_key: 'x' })).error);
  assert.ok((await anon.auth.signUp({ email: 'stranger@example.org', password: PASSWORD })).error, 'sign-up is closed');
  const unprotected = sql("select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity"); assert.equal(unprotected, '0');
  assert.equal((await fetch(`${process.env.SUPABASE_URL}/functions/v1/staff-accounts`, { method: 'POST', headers: { apikey: process.env.SUPABASE_PUBLISHABLE_KEY, 'x-server-key': 'guess' }, body: '{"action":"delete"}' })).status, 401);
});
test('a staff token used directly on the database is held to the same role', async () => {
  const direct = (b) => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${b.jar.cf_access}` } } });
  const editor = direct(staff.editor); const admin = direct(staff.admin);
  for (const t of ['membership_applications', 'visitor_enquiries', 'contact_messages', 'application_notes', 'email_logs', 'audit_logs', 'invitations']) assert.ok(!(await editor.from(t).select('id')).data?.length, t);
  assert.ok((await admin.from('email_logs').select('link')).error, 'secret links stay hidden');
  assert.ok((await admin.from('email_logs').select('data')).error);
  assert.ok((await admin.from('invitations').select('token_hash')).error);
  assert.ok((await admin.from('password_resets').select('id')).error);
  assert.ok((await admin.from('profiles').update({ email: 'x@y.z' }).neq('email', '')).error);
  assert.ok((await admin.from('audit_logs').delete().gt('id', 0)).error, 'the activity log cannot be erased');
});

test('membership: assign, note, follow up, resolve', async () => {
  const o = staff.officer; const { rows } = ok(await o.get('/api/admin/membership?q=mary%20j&status=pending')); assert.equal(rows.length, 1);
  const path = `/api/admin/membership/${rows[0].id}`; const { id: officer } = ok(await o.get('/api/admin/me'));
  ok(await staff.admin.patch(path, { assigned_to: officer }));
  assert.ok(ok(await o.get('/api/admin/notifications')).some((n) => n.title.includes('assigned Mary Johnson')));
  ok(await o.post('/api/admin/notes', { membership_id: rows[0].id, kind: 'call', body: 'Left a voicemail' }), 201);
  ok(await o.post('/api/admin/follow-ups', { membership_id: rows[0].id, title: 'Call Mary', due_at: '2026-01-01T09:00', assigned_to: officer }), 201);
  await tick();
  assert.equal(sql("select count(*) from email_logs where template_key = 'follow_up_due' and recipient = 'officer@example.org'"), '1');
  ok(await o.patch(path, { status: 'accepted' }));
  const full = ok(await o.get(path)); assert.equal(full.record.status, 'accepted'); assert.ok(full.record.resolved_by); assert.equal(full.notes.length, 2);
  ok(await o.del(path), 403);
  const audit = JSON.stringify(ok(await staff.admin.get('/api/admin/audit'))); assert.ok(audit.includes('membership_applications')); assert.ok(!audit.includes('Mary'), 'no names in the activity log');
  assert.ok((await o.get('/api/admin/membership/export.csv')).data.includes('Mary Johnson'));
});
test('a visitor can become an applicant without retyping', async () => {
  const { rows } = ok(await staff.officer.get('/api/admin/visitors')); const p = `/api/admin/visitors/${rows[0].id}`;
  ok(await staff.officer.post(`${p}/apply`, { phone: '3015550100', preferred_contact: 'text' }), 400);
  ok(await staff.officer.post(`${p}/apply`, { phone: '3015550100', preferred_contact: 'text', confirmed: true }), 201);
  assert.equal(ok(await staff.officer.get(p)).related.length, 2);
});

test('content: draft, preview, publish, history, schedule, original', async () => {
  const e = staff.editor; const p = '/api/admin/content/home_hero'; const { content } = ok(await e.get(p));
  ok(await e.put(`${p}/draft`, { content: { ...content, heading: 'A brand new welcome' } }));
  assert.ok(!(await browser().get('/')).data.includes('A brand new welcome'));
  assert.equal((await browser().get('/?preview')).status, 302); assert.equal((await staff.officer.get('/?preview')).status, 302);
  assert.ok((await e.get('/?preview')).data.includes('A brand new welcome'));
  ok(await e.post(`${p}/publish`)); assert.ok((await browser().get('/')).data.includes('A brand new welcome'));
  ok(await e.put(`${p}/draft`, { content: { ...content, heading: 'Scheduled words' } })); ok(await e.post(`${p}/publish`, { publish_at: '2020-01-01T10:00' }), 400);
  ok(await e.post(`${p}/publish`, { publish_at: '2099-01-01T10:00' })); await tick(); assert.ok(!(await browser().get('/')).data.includes('Scheduled words'));
  sql("update content_sections set publish_at = now() - interval '1 minute'"); await tick(); assert.ok((await browser().get('/')).data.includes('Scheduled words'));
  const { revisions } = ok(await e.get(p)); assert.equal(revisions.length, 2);
  ok(await e.post(`${p}/restore/${revisions[1].id}`)); ok(await e.post(`${p}/publish`)); assert.ok((await browser().get('/')).data.includes('A brand new welcome'));
  ok(await e.post(`${p}/original`)); assert.ok((await browser().get('/')).data.includes('Welcome to Crossfire Worship Center</h1>'));
});

const picture = async (color) => { const f = new FormData(); f.append('file', new Blob([await sharp({ create: { width: 3000, height: 2000, channels: 3, background: color } }).jpeg().toBuffer()], { type: 'image/jpeg' }), 'Easter_flyer.jpg'); f.append('category', 'poster'); return f; };
test('media: upload, attach to an event, feature, replace, protect from deletion', async () => {
  const e = staff.editor; const bad = new FormData(); bad.append('file', new Blob(['hello']), 'x.jpg'); ok(await e.post('/api/admin/media', bad), 400); ok(await staff.officer.post('/api/admin/media', await picture('red')), 403);
  const m = ok(await e.post('/api/admin/media', await picture('red')), 201); assert.equal(m.title, 'Easter flyer'); assert.equal(m.width, 2000);
  assert.equal((await fetch(m.url)).headers.get('content-type'), 'image/webp');
  ok(await e.patch(`/api/admin/media/${m.id}`, { is_featured: true }));
  const event = { title: 'Easter Service', description: '', category: 'worship', location: 'Sanctuary', starts_at: '2027-03-28T10:45', ends_at: '2027-03-28T12:30', all_day: false, status: 'published', publish_at: '', is_public: true, is_featured: true, link_url: '', link_label: '', recurrence: 'none', recur_interval: 1, recur_until: '', reminder_enabled: false, reminder_emails: [], poster_id: m.id };
  ok(await e.post('/api/admin/events', { ...event, ends_at: '2027-03-28T09:00' }), 400);
  const { id } = ok(await e.post('/api/admin/events', event), 201);
  const day = async () => ok(await browser().get('/api/public/events?from=2027-03-28&to=2027-03-29')).events;
  assert.equal((await day())[0].start, '2027-03-28T14:45:00.000Z'); assert.equal((await day())[0].poster.url, m.url);
  assert.ok((await browser().get('/')).data.includes(m.thumb_url), 'poster on the homepage');
  const replaced = ok(await e.post(`/api/admin/media/${m.id}/replace`, await picture('blue'))); assert.equal((await day())[0].poster.url, replaced.url);
  assert.match(ok(await e.del(`/api/admin/media/${m.id}`), 409).error, /Easter Service/);
  ok(await e.patch(`/api/admin/media/${m.id}`, { expires_at: '2020-01-01T00:00' })); assert.equal((await day())[0].poster, null); assert.ok(!(await browser().get('/')).data.includes(replaced.thumb_url), 'expired poster is gone');
  ok(await e.put(`/api/admin/events/${id}`, { ...event, status: 'cancelled' })); assert.equal((await day())[0].cancelled, true);
  ok(await e.put(`/api/admin/events/${id}`, { ...event, status: 'draft' })); assert.equal((await day()).length, 0);
  ok(await e.put(`/api/admin/events/${id}`, { ...event, is_public: false })); assert.equal((await day()).length, 0);
  ok(await e.put(`/api/admin/events/${id}`, { ...event, recurrence: 'weekly' })); ok(await e.put(`/api/admin/events/${id}/dates/2027-04-04`, { is_cancelled: true, note: 'No service' }));
  assert.deepEqual(ok(await browser().get('/api/public/events?from=2027-03-28&to=2027-04-12')).events.map((x) => x.cancelled), [false, true, false]);
});
test('gallery albums appear once published', async () => {
  const m = ok(await staff.editor.post('/api/admin/media', await picture('green')), 201); const a = ok(await staff.editor.get('/api/admin/albums')).rows[0];
  ok(await staff.editor.post('/api/admin/album-items', { album_id: a.id, media_id: m.id, caption: 'Together', sort_order: 1 }), 201);
  assert.equal(ok(await browser().get('/api/public/gallery')).albums.length, 0);
  ok(await staff.editor.patch(`/api/admin/albums/${a.id}`, { status: 'published' })); assert.equal(ok(await browser().get('/api/public/gallery')).albums[0].images[0].alt, 'Together');
  ok(await staff.editor.patch(`/api/admin/albums/${a.id}`, { status: 'draft' }));
});

test('email: sent once, retried, failures recorded, delivery reports verified', async () => {
  const real = globalThis.fetch; const sent = []; let mode = 'ok';
  globalThis.fetch = async (url, init) => { if (!String(url).startsWith('https://api.resend.com')) return real(url, init); if (mode === 'down') return new Response('{}', { status: 500 }); if (mode === 'bad') return new Response('{"message":"Invalid address"}', { status: 422 }); const body = JSON.parse(init.body); sent.push(body); return Response.json({ id: `re_${sent.length}` }); };
  config.resendKey = 're_test';
  try {
    sql("delete from email_logs"); const b = browser(); ok(await b.post('/api/public/membership', { ...applicant, full_name: 'Tom <b>& Co', email: 'tom@example.com' }), 201);
    for (let i = 0; i < 40 && sql("select count(*) from email_logs where status <> 'sent'") !== '0'; i++) await new Promise((r) => setTimeout(r, 250));
    assert.equal(sent.length, 4); const mail = sent.find((s) => s.to[0] === 'tom@example.com'); assert.equal(mail.reply_to, 'crossfireworshipcenter@gmail.com'); assert.ok(!mail.html.includes('<b>&'));
    assert.equal(sql("select count(*) from email_logs where link is not null"), '0', 'links are blanked after sending');
    await tick(); assert.equal(sent.length, 4, 'nothing is sent twice');
    const event = JSON.stringify({ type: 'email.bounced', data: { email_id: 're_1', bounce: { message: 'Mailbox full' } } }); const t = String(Math.floor(Date.now() / 1000)); const sig = createHmac('sha256', 'test-secret').update(`msg.${t}.${event}`).digest('base64');
    const hook = (s) => real(`${base}/api/webhooks/resend`, { method: 'POST', headers: { 'svix-id': 'msg', 'svix-timestamp': t, 'svix-signature': `v1,${s}` }, body: event });
    assert.equal((await hook('AAAA')).status, 401); assert.equal((await hook(sig)).status, 204); assert.equal(sql("select error from email_logs where status = 'bounced'"), 'Mailbox full');
    const queue = (e) => sql(`insert into email_logs (template_key, recipient) values ('test_message', '${e}')`);
    mode = 'down'; queue('later@example.com'); await tick(); assert.equal(sql("select status || attempts from email_logs where recipient = 'later@example.com'"), 'queued1');
    mode = 'bad'; queue('bad@example.com'); await tick(); assert.equal(sql("select status from email_logs where recipient = 'bad@example.com'"), 'failed');
    mode = 'ok'; sql("insert into email_logs (template_key, recipient, created_at) values ('test_message', 'old@example.com', now() - interval '3 days')"); await tick(); assert.ok(!sent.some((s) => s.to[0] === 'old@example.com'), 'stale mail is not sent');
  } finally { globalThis.fetch = real; config.resendKey = ''; }
});
test('event reminders go to the list and to visitors expected that day, once', async () => {
  sql(`delete from email_logs; insert into events (title, starts_at, status, reminder_enabled, reminder_emails) values ('Prayer night', now() + interval '3 hours', 'published', true, '{team@example.org}');
       insert into visitor_enquiries (full_name, email, visit_date, consent_at) values ('V', 'v@example.com', ((now() + interval '3 hours') at time zone 'America/New_York')::date, now());`);
  await tick(); await tick(); assert.equal(sql("select string_agg(recipient, ',' order by recipient) from email_logs where template_key = 'event_reminder'"), 'team@example.org,v@example.com');
});

test('password reset: same answer for everyone, one use, ends other sessions', async () => {
  const b = browser(); const known = ok(await b.post('/api/auth/forgot', { email: 'officer@example.org' })); assert.deepEqual(ok(await b.post('/api/auth/forgot', { email: 'nobody@example.org' })), known);
  await new Promise((r) => setTimeout(r, 500)); const token = sql("select link from email_logs where template_key = 'password_reset'").split('/reset/')[1];
  ok(await b.post('/api/auth/reset', { token, password: 'a-new-long-password' })); ok(await b.post('/api/auth/reset', { token, password: 'another-long-password' }), 410);
  ok(await b.post('/api/auth/login', { email: 'officer@example.org', password: PASSWORD }), 401); ok(await b.post('/api/auth/login', { email: 'officer@example.org', password: 'a-new-long-password' }));
  assert.equal(sql("select count(*) from auth.sessions s join auth.users u on u.id = s.user_id where u.email = 'officer@example.org'"), '1');
});
test('suspension takes effect at once', async () => {
  const { profiles } = ok(await staff.super.get('/api/admin/users')); const id = profiles.find((p) => p.email === 'editor@example.org').id;
  ok(await staff.editor.get('/api/admin/me')); ok(await staff.super.patch(`/api/admin/users/${id}`, { status: 'suspended' }));
  assert.equal((await staff.editor.get('/api/admin/me')).status, 401); ok(await browser().post('/api/auth/login', { email: 'editor@example.org', password: PASSWORD }), 401);
  ok(await staff.super.patch(`/api/admin/users/${id}`, { status: 'active' })); ok(await browser().post('/api/auth/login', { email: 'editor@example.org', password: PASSWORD }));
});
test('the last super admin cannot be removed', () => { assert.throws(() => sql("update public.profiles set role = 'church_admin' where role = 'super_admin'"), /At least one active Super Admin/); });

test('old addresses still lead somewhere, and private files are not served', async () => {
  const b = browser(); for (const [from, to] of [['/about-2/', '/get_to_know_us.html'], ['/wp-admin/', '/admin'], ['/donate', '/donate.integrated.html'], ['/womens-ministry/', '/women_ministry.html'], ['/index.html', '/'], ['/members.html', '/'], ['/members_dashboard.html', '/'], ['/members/members.html', '/'], ['/members', '/']]) { const r = await b.get(from); assert.equal(r.status, 301); assert.equal(r.headers.get('location'), to); }
  for (const p of ['/', '/contact.html', '/gallery.html', '/declaration_of_faith.html', '/get_to_know_us.html', '/donate.integrated.html', '/men_ministry.html', '/women_ministry.html', '/youth_ministry.html', '/praise_and_worship.html', '/bible_quest_expanded_v2.html', '/join.html', '/privacy.html', '/layout.css', '/robots.txt', '/sitemap.xml', '/admin', '/health']) assert.equal((await b.get(p)).status, 200, p);
  for (const p of ['/nope', '/package.json', '/server/index.js', '/.env', '/wp-login.php', '/..%2fpackage.json']) assert.equal((await b.get(p)).status, 404, p);
});

test('the bare domain leads to www with the path kept, and www does not redirect', async () => {
  const { request } = await import('node:http');
  const visit = (host, path) => new Promise((done, fail) => { const r = request(base + path, { headers: { host } }, (res) => { res.resume(); done(res); }); r.on('error', fail); r.end(); });
  const bare = await visit('crossfireworshipcenter.org', '/contact.html?a=1'); assert.equal(bare.statusCode, 307); assert.equal(bare.headers.location, 'https://www.crossfireworshipcenter.org/contact.html?a=1');
  assert.equal((await visit('crossfireworshipcenter.org', '//evil.example/x')).headers.location, 'https://www.crossfireworshipcenter.org//evil.example/x');
  const www = await visit('www.crossfireworshipcenter.org', '/'); assert.equal(www.statusCode, 200); assert.equal(www.headers['x-robots-tag'], undefined);
});
