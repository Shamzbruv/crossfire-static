// The admin API. Every query runs with the staff member's own access, so the
// database enforces their role even if a check here were missed.
import { randomUUID } from 'node:crypto';
import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { config } from './config.js';
import { hashToken, must, newToken, server, staffAccount } from './supabase.js';
import { allow, requireStaff } from './auth.js';
import { httpError } from './http.js';
import { expand } from './recurrence.js';
import { defaults } from './content.js';
import { sectionByKey, sections, safeUrl, validateContent } from './content-schema.js';
import { invalidate, timezone } from './site-data.js';
import { queueEmail, renderEmail } from './mail.js';
import { tick } from './worker.js';

export const adminRoutes = express.Router();
adminRoutes.use(requireStaff);
const uuid = z.uuid();
adminRoutes.param('id', (_req, _res, next, id) => next(uuid.safeParse(id).success ? undefined : httpError(404, 'That record was not found.')));

// ---------------------------------------------------------------- validation
const text = (max = 300) => z.string().trim().max(max, `Keep this under ${max} characters.`);
const need = (label, max = 200) => text(max).min(1, `${label} is needed.`);
const link = text(1000).refine((v) => !v || safeUrl(v), 'Links must be a full web address, such as https://example.org.').transform((v) => v || null).nullish();
const id = uuid.nullish();
const email = z.string().trim().toLowerCase().max(200).pipe(z.email('Enter a valid email address.'));
const dateOnly = z.string().refine((v) => DateTime.fromFormat(v, 'yyyy-MM-dd').isValid, 'Enter a valid date.');
const optionalDate = z.union([dateOnly, z.literal(''), z.null()]).transform((v) => v || null);
/** Times are typed as church local time ("2027-01-03T10:00") and stored in UTC. */
const time = (tz, label) => z.string().transform((v, ctx) => {
  const t = DateTime.fromISO(v, { zone: tz });
  if (!t.isValid) { ctx.addIssue({ code: 'custom', message: `${label} is not a valid date and time.` }); return z.NEVER; }
  return t.toUTC().toISO();
});
const optionalTime = (tz, label) => z.union([z.literal('').transform(() => null), z.null(), time(tz, label)]).optional();
function parse(schema, value) {
  const r = schema.safeParse(value ?? {});
  if (!r.success) {
    const issue = r.error.issues[0]; const deepest = issue.errors?.flat().at(-1) ?? issue;
    throw httpError(400, deepest.code === 'custom' || deepest.code === 'too_small' || deepest.code === 'too_big' || deepest.code === 'invalid_format' ? deepest.message : `Please check "${String(issue.path[0] ?? 'the form')}".`);
  }
  return r.data;
}

// ---------------------------------------------------------------- me, dashboard
adminRoutes.get('/me', async (req, res) => {
  const { staff } = req;
  const [unread, tz] = await Promise.all([must(staff.db.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)), timezone()]);
  res.json({ id: staff.id, name: staff.name, email: staff.email, role: staff.role, roleLabel: staff.roleLabel, permissions: staff.permissions, unread: unread.count, timezone: tz });
});

adminRoutes.get('/dashboard', async (req, res) => {
  const { db, can, id: me } = req.staff;
  const count = async (query) => (await must(query)).count;
  const head = (table) => db.from(table).select('id', { count: 'exact', head: true });
  const monthAgo = DateTime.now().minus({ days: 30 }).toISO();
  const out = {}; const jobs = [];
  const add = (key, promise) => jobs.push(promise.then((v) => { out[key] = v; }));
  const people = 'id,full_name,status,created_at';
  if (can('membership')) {
    add('membershipOpen', count(head('membership_applications').in('status', ['pending', 'contacted', 'in_review'])));
    add('membershipNew', count(head('membership_applications').eq('status', 'pending')));
    add('membershipMonth', count(head('membership_applications').gte('created_at', monthAgo)));
    add('recentMembership', must(db.from('membership_applications').select(people).order('created_at', { ascending: false }).limit(5)));
  }
  if (can('visitors')) {
    add('visitorsNew', count(head('visitor_enquiries').eq('status', 'new')));
    add('visitorsMonth', count(head('visitor_enquiries').gte('created_at', monthAgo)));
    add('recentVisitors', must(db.from('visitor_enquiries').select(`${people},visit_date,guests`).order('created_at', { ascending: false }).limit(5)));
  }
  if (can('messages')) add('messagesNew', count(head('contact_messages').eq('status', 'new')));
  if (can('content')) add('draftSections', count(db.from('content_sections').select('key', { count: 'exact', head: true }).not('draft', 'is', null)));
  if (can('communications')) add('emailsFailed', count(head('email_logs').in('status', ['failed', 'bounced', 'complained']).gte('created_at', monthAgo)));
  if (can('events')) add('upcoming', (async () => { const now = DateTime.now(); return (await occurrences(db, now.toISO(), now.plus({ days: 14 }).toISO())).filter((e) => e.status !== 'draft').slice(0, 6); })());
  if (can('membership') || can('visitors') || can('messages')) add('followUps', must(db.from('follow_up_tasks').select('*').eq('assigned_to', me).is('completed_at', null).order('due_at').limit(8)));
  await Promise.all(jobs);
  res.json(out);
});

adminRoutes.get('/notifications', async (req, res) => res.json(await must(req.staff.db.from('notifications').select('*').order('created_at', { ascending: false }).limit(30))));
adminRoutes.post('/notifications/read', async (req, res) => { await must(req.staff.db.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null)); res.json({ ok: true }); });
adminRoutes.get('/staff', async (req, res) => res.json(await must(req.staff.db.from('profiles').select('id,full_name,role,status,roles(permissions)').eq('status', 'active').order('full_name'))));

// ---------------------------------------------------------------- website content
const content = express.Router(); adminRoutes.use('/content', allow('content'), content);
const describe = (s, row) => ({ key: s.key, label: s.label, group: s.group, page: s.page, anchor: s.anchor, hasDraft: Boolean(row?.draft), publishAt: row?.publish_at ?? null, publishedAt: row?.published_at ?? null, customised: Boolean(row?.published), updatedAt: row?.updated_at ?? null });
const findSection = (req) => sectionByKey.get(req.params.key) || (() => { throw httpError(404, 'That section does not exist.'); })();
const row = (req, key) => must(req.staff.db.from('content_sections').select('*').eq('key', key).maybeSingle());

content.get('/', async (req, res) => {
  const rows = new Map((await must(req.staff.db.from('content_sections').select('*'))).map((r) => [r.key, r]));
  res.json(sections.map((s) => describe(s, rows.get(s.key))));
});
content.get('/:key', async (req, res) => {
  const s = findSection(req);
  const [current, revisions] = await Promise.all([row(req, s.key), must(req.staff.db.from('content_revisions').select('id,published_by_name,created_at,content').eq('section_key', s.key).order('created_at', { ascending: false }).limit(20))]);
  res.json({ ...describe(s, current), fields: s.fields, help: s.help, warning: s.warning, content: { ...defaults[s.key], ...(current?.draft ?? current?.published ?? {}) },
    revisions: revisions.map((r) => ({ id: r.id, by: r.published_by_name, at: r.created_at, original: r.content === null })) });
});
const saveDraft = (req, key, values) => must(req.staff.db.from('content_sections').upsert({ key, updated_by: req.staff.id, ...values }));
content.put('/:key/draft', async (req, res) => {
  const s = findSection(req);
  await saveDraft(req, s.key, { draft: validateContent(s, req.body?.content), publish_at: null });
  res.json({ ok: true });
});
content.post('/:key/publish', async (req, res) => {
  const s = findSection(req); const tz = await timezone();
  const { publish_at: at } = parse(z.object({ publish_at: optionalTime(tz, 'The publishing time') }), req.body);
  if (at) {
    if (new Date(at) <= new Date()) throw httpError(400, 'Choose a time in the future.');
    const updated = await must(req.staff.db.from('content_sections').update({ publish_at: at, updated_by: req.staff.id }).eq('key', s.key).not('draft', 'is', null).select('key'));
    if (!updated.length) throw httpError(404, 'There is no draft to schedule.');
  } else { await must(req.staff.db.rpc('publish_section', { p_key: s.key })); invalidate(); }
  res.json({ ok: true });
});
content.post('/:key/discard', async (req, res) => { const s = findSection(req); await must(req.staff.db.from('content_sections').update({ draft: null, publish_at: null, updated_by: req.staff.id }).eq('key', s.key)); res.json({ ok: true }); });
content.post('/:key/original', async (req, res) => { const s = findSection(req); await saveDraft(req, s.key, { draft: null, published: null, publish_at: null, published_at: null }); invalidate(); res.json({ ok: true }); });
content.post('/:key/restore/:revision', async (req, res) => {
  const s = findSection(req); const revision = parse(z.coerce.number().int(), req.params.revision);
  const r = await must(req.staff.db.from('content_revisions').select('content').eq('section_key', s.key).eq('id', revision).maybeSingle());
  if (!r) throw httpError(404, 'That version was not found.');
  await saveDraft(req, s.key, { draft: r.content ?? defaults[s.key], publish_at: null });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- simple records
const search = (q) => String(q || '').replace(/[^\p{L}\p{N}@.\-+' ]/gu, ' ').trim().slice(0, 80);
const PAGE = 50;
const people = 'assigned:profiles!assigned_to(id,full_name)';
const parent = { membership_id: id, visitor_id: id, message_id: id };
const statusLabel = (s) => s.replace(/_/g, ' ');

const resources = {
  announcements: { perm: 'content', live: true, order: ['created_at', false], search: ['title', 'body'], filter: ['status'], create: true, remove: true,
    schema: (tz) => z.object({ title: need('A title'), body: text(4000), link_url: link, link_label: text(80).nullish(), status: z.enum(['draft', 'published', 'archived']), publish_at: optionalTime(tz, 'The start'), expires_at: optionalTime(tz, 'The end'), is_pinned: z.boolean() }) },
  albums: { table: 'gallery_albums', perm: 'media', live: true, order: ['sort_order', true], create: true, remove: true, select: '*,items:gallery_items(id,caption,sort_order,media:media_assets(id,title,thumb_url,alt_text))',
    schema: () => z.object({ title: need('A name'), description: text(1000), status: z.enum(['draft', 'published', 'archived']), sort_order: z.number().int() }) },
  'album-items': { table: 'gallery_items', perm: 'media', live: true, order: ['sort_order', true], create: true, remove: true,
    schema: () => z.object({ album_id: uuid, media_id: uuid, caption: text(300), sort_order: z.number().int() }) },
  media: { table: 'media_assets', live: true, order: ['created_at', false], search: ['title', 'alt_text'], filter: ['category'], select: '*,events:event_media(event:events(id,title))', archivable: true, writePerm: 'media',
    schema: (tz) => z.object({ title: need('A title'), alt_text: text(300), category: z.enum(['general', 'poster', 'gallery', 'people', 'ministry', 'hero']), is_featured: z.boolean(), show_from: optionalTime(tz, 'The start'), expires_at: optionalTime(tz, 'The end'), archived: z.boolean() }).partial(),
    before: ({ archived, ...v }) => (archived === undefined ? v : { ...v, archived_at: archived ? new Date().toISOString() : null }) },
  membership: { table: 'membership_applications', perm: 'membership', order: ['created_at', false], search: ['full_name', 'email', 'phone'], filter: ['status', 'assigned_to'], remove: true, record: 'membership_id', select: `*,${people},visitor:visitor_enquiries(id,visit_date,status)`,
    schema: () => z.object({ status: z.enum(['pending', 'contacted', 'in_review', 'accepted', 'declined', 'withdrawn']), assigned_to: id }) },
  visitors: { table: 'visitor_enquiries', perm: 'visitors', order: ['created_at', false], search: ['full_name', 'email', 'phone'], filter: ['status', 'assigned_to'], remove: true, record: 'visitor_id', select: `*,${people}`,
    schema: () => z.object({ status: z.enum(['new', 'contacted', 'confirmed', 'visited', 'no_show', 'closed']), assigned_to: id, outcome: text(2000), visit_date: optionalDate }) },
  messages: { table: 'contact_messages', perm: 'messages', order: ['created_at', false], search: ['full_name', 'email', 'subject'], filter: ['status', 'kind', 'assigned_to'], remove: true, record: 'message_id', select: `*,${people}`,
    schema: () => z.object({ status: z.enum(['new', 'in_progress', 'closed']), assigned_to: id }) },
  notes: { table: 'application_notes', order: ['created_at', false], filter: Object.keys(parent), create: true, select: '*,author:profiles(full_name)', noEdit: true,
    schema: () => z.object({ ...parent, kind: z.enum(['note', 'call', 'email', 'text', 'meeting']), body: need('A note', 4000) }) },
  'follow-ups': { table: 'follow_up_tasks', order: ['due_at', true], filter: Object.keys(parent), create: true, remove: true, select: `*,${people}`,
    schema: (tz) => z.object({ ...parent, title: need('A description'), due_at: time(tz, 'The due date'), assigned_to: id, completed: z.boolean() }).partial({ completed: true }),
    before: ({ completed, ...v }) => ({ ...v, ...(completed === undefined ? {} : { completed_at: completed ? new Date().toISOString() : null }), ...(v.due_at ? { notified_at: null } : {}) }) },
  emails: { table: 'email_logs', perm: 'communications', order: ['created_at', false], search: ['recipient', 'subject'], filter: ['status'], select: 'id,template_key,recipient,subject,status,attempts,error,created_at,sent_at', noEdit: true },
  audit: { table: 'audit_logs', perm: 'audit', order: ['created_at', false], search: ['actor_name', 'summary'], filter: ['entity'], noEdit: true },
};

for (const [name, r] of Object.entries(resources)) {
  const table = r.table || name; const select = r.select || '*'; const path = `/${name}`;
  const guard = r.perm ? [allow(r.perm)] : []; const writeGuard = r.writePerm ? [allow(r.writePerm)] : guard;

  adminRoutes.get(path, ...guard, async (req, res) => {
    const pageNo = Math.max(0, Number.parseInt(req.query.page, 10) || 0);
    let q = req.staff.db.from(table).select(select, { count: 'exact' }).order(r.order[0], { ascending: r.order[1] }).range(pageNo * PAGE, pageNo * PAGE + PAGE - 1);
    for (const f of r.filter || []) if (typeof req.query[f] === 'string' && req.query[f]) q = req.query[f] === 'none' ? q.is(f, null) : q.in(f, req.query[f].split(',').slice(0, 10));
    const s = search(req.query.q);
    if (s && r.search) q = q.or(r.search.map((c) => `${c}.ilike."%${s}%"`).join(','));
    if (r.archivable) q = req.query.archived === '1' ? q.not('archived_at', 'is', null) : q.is('archived_at', null);
    const { rows, count } = await must(q);
    res.json({ rows, count, pageSize: PAGE });
  });
  if (r.noEdit !== true || r.create) {
    const clean = async (body, partial) => {
      const schema = r.schema(await timezone());
      const v = parse(partial ? schema.partial() : schema, body);
      return r.before ? r.before(v) : v;
    };
    if (r.create) adminRoutes.post(path, ...writeGuard, async (req, res) => {
      const saved = await must(req.staff.db.from(table).insert(await clean(req.body, false)).select(select).single());
      if (r.live) invalidate();
      res.status(201).json(saved);
    });
    if (!r.noEdit) adminRoutes.patch(`${path}/:id`, ...writeGuard, async (req, res) => {
      const values = await clean(req.body, true);
      if (!Object.keys(values).length) throw httpError(400, 'There was nothing to change.');
      const before = r.record ? await must(req.staff.db.from(table).select('status,assigned_to,full_name').eq('id', req.params.id).maybeSingle()) : null;
      const saved = await must(req.staff.db.from(table).update(values).eq('id', req.params.id).select(select).maybeSingle());
      if (!saved) throw httpError(404, 'That record was not found.');
      if (r.live) invalidate();
      if (before && before.status !== saved.status) await must(req.staff.db.from('application_notes').insert({ [r.record]: saved.id, kind: 'status', body: `Status changed from ${statusLabel(before.status)} to ${statusLabel(saved.status)}.` }));
      if (before && saved.assigned_to && before.assigned_to !== saved.assigned_to && saved.assigned_to !== req.staff.id) await must(server.from('notifications').insert({ profile_id: saved.assigned_to, title: `${req.staff.name} assigned ${saved.full_name} to you`, link: `/${name}/${saved.id}` }));
      res.json(saved);
    });
    if (r.remove) adminRoutes.delete(`${path}/:id`, ...writeGuard, async (req, res) => {
      const gone = await must(req.staff.db.from(table).delete().eq('id', req.params.id).select('id'));
      if (!gone.length) throw httpError(403, 'Only an administrator can delete this.');
      if (r.live) invalidate();
      res.json({ ok: true });
    });
  }
  if (r.record) {
    adminRoutes.get(`${path}/export.csv`, ...guard, async (req, res) => {
      const columns = { membership: ['created_at', 'full_name', 'email', 'phone', 'preferred_contact', 'visited_before', 'ministry_interests', 'reason', 'additional_info', 'status', 'resolved_at'], visitors: ['created_at', 'full_name', 'email', 'phone', 'visit_date', 'guests', 'questions', 'status', 'outcome'], messages: ['created_at', 'kind', 'full_name', 'email', 'phone', 'subject', 'message', 'status'] }[name];
      const all = [];
      for (let from = 0; ; from += 1000) { const part = await must(req.staff.db.from(table).select(columns.join(',')).order('created_at').order('id').range(from, from + 999)); all.push(...part); if (part.length < 1000) break; }
      // A leading ' stops spreadsheets from running a cell as a formula.
      const cell = (v) => { let s = Array.isArray(v) ? v.join('; ') : String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
      res.type('text/csv').attachment(`crossfire-${name}.csv`).send(`\ufeff${columns.join(',')}\r\n${all.map((a) => columns.map((c) => cell(a[c])).join(',')).join('\r\n')}`);
    });
    adminRoutes.get(`${path}/:id`, ...guard, async (req, res) => {
      const { db } = req.staff;
      const [record, notes, tasks] = await Promise.all([
        must(db.from(table).select(select).eq('id', req.params.id).maybeSingle()),
        must(db.from('application_notes').select('*,author:profiles(full_name)').eq(r.record, req.params.id).order('created_at', { ascending: false })),
        must(db.from('follow_up_tasks').select(`*,${people}`).eq(r.record, req.params.id).order('due_at'))]);
      if (!record) throw httpError(404, 'That record was not found.');
      const related = name === 'visitors' && req.staff.can('membership') ? await must(db.from('membership_applications').select('id,status').eq('visitor_id', record.id)) : [];
      res.json({ record, notes, tasks, related });
    });
  }
}

adminRoutes.post('/visitors/:id/apply', allow('visitors'), allow('membership'), async (req, res) => {
  const { db } = req.staff;
  const body = parse(z.object({ phone: need('A telephone number', 40).min(7, 'A telephone number is needed.'), preferred_contact: z.enum(['email', 'phone', 'text']), confirmed: z.literal(true) }), req.body);
  const v = await must(db.from('visitor_enquiries').select('*').eq('id', req.params.id).maybeSingle());
  if (!v) throw httpError(404, 'That record was not found.');
  const saved = await must(db.from('membership_applications').insert({ full_name: v.full_name, email: v.email, phone: body.phone, preferred_contact: body.preferred_contact, visited_before: v.status === 'visited' ? true : null, consent_at: new Date().toISOString(), source: 'visitor', visitor_id: v.id }).select('id').single());
  res.status(201).json(saved);
});

// ---------------------------------------------------------------- media upload
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } }).single('file');
async function store(db, file) {
  if (!file) throw httpError(400, 'Choose an image to upload.');
  let full; let thumb;
  try {
    const source = sharp(file.buffer, { limitInputPixels: 100_000_000 }).rotate(); // rotate() applies the camera's orientation, and location data is dropped
    [full, thumb] = await Promise.all([
      source.clone().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true }),
      source.clone().resize({ width: 640, height: 800, fit: 'inside', withoutEnlargement: true }).webp({ quality: 74 }).toBuffer()]);
  } catch { throw httpError(400, 'That file is not an image we can use. Please choose a JPG, PNG, WebP or GIF.'); }
  const base = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}`; const bucket = db.storage.from('media');
  for (const [name, data] of [[`${base}.webp`, full.data], [`${base}-small.webp`, thumb]]) {
    const { error } = await bucket.upload(name, data, { contentType: 'image/webp', cacheControl: '31536000' });
    if (error) throw httpError(502, 'The image could not be stored. Please try again.');
  }
  const address = (name) => bucket.getPublicUrl(name).data.publicUrl;
  return { url: address(`${base}.webp`), thumb_url: address(`${base}-small.webp`), storage_path: `${base}.webp`, width: full.info.width, height: full.info.height, size_bytes: full.info.size };
}
adminRoutes.post('/media', allow('media'), upload, async (req, res) => {
  const v = parse(z.object({ title: text(200).optional(), alt_text: text(300).optional().default(''), category: z.enum(['general', 'poster', 'gallery', 'people', 'ministry', 'hero']).optional().default('general') }), req.body);
  const file = await store(req.staff.db, req.file);
  const title = v.title || Buffer.from(req.file.originalname, 'latin1').toString('utf8').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 200) || 'Image';
  res.status(201).json(await must(req.staff.db.from('media_assets').insert({ ...file, title, alt_text: v.alt_text, category: v.category }).select().single()));
});
adminRoutes.post('/media/:id/replace', allow('media'), upload, async (req, res) => {
  const { db } = req.staff;
  const old = await must(db.from('media_assets').select('*').eq('id', req.params.id).maybeSingle());
  if (!old) throw httpError(404, 'That image was not found.');
  const saved = await must(db.from('media_assets').update(await store(db, req.file)).eq('id', old.id).select().single());
  // The old file is kept so that earlier versions of a page can still be restored.
  if (req.staff.can('content')) await must(db.rpc('replace_media_url', { p_old: old.url, p_new: saved.url }));
  invalidate();
  res.json(saved);
});
adminRoutes.delete('/media/:id', allow('media'), async (req, res) => {
  const { db } = req.staff;
  const [asset, used, events, albums] = await Promise.all([
    must(db.from('media_assets').select('*').eq('id', req.params.id).maybeSingle()),
    must(server.from('content_sections').select('key,draft,published')),
    must(server.from('event_media').select('event:events(title)').eq('media_id', req.params.id)),
    must(server.from('gallery_items').select('album:gallery_albums(title)').eq('media_id', req.params.id))]);
  if (!asset) throw httpError(404, 'That image was not found.');
  const places = [...used.filter((s) => JSON.stringify([s.draft, s.published]).includes(asset.url)).map((s) => sectionByKey.get(s.key)?.label || s.key), ...events.map((e) => `event “${e.event.title}”`), ...albums.map((a) => `album “${a.album.title}”`)];
  if (places.length) throw httpError(409, `This image is used in ${places.join(', ')}. Remove it there first, or archive it instead.`);
  await must(db.from('media_assets').delete().eq('id', asset.id));
  if (asset.storage_path) await db.storage.from('media').remove([asset.storage_path, asset.storage_path.replace('.webp', '-small.webp')]);
  invalidate();
  res.json({ ok: true });
});

// ---------------------------------------------------------------- events
const eventSelect = '*,exceptions:event_exceptions(*),media:event_media(sort_order,asset:media_assets(id,title,url,thumb_url,alt_text))';
async function occurrences(db, from, to) {
  const tz = await timezone();
  const rows = await must(db.from('events').select(eventSelect).neq('status', 'archived').lt('starts_at', DateTime.fromISO(to, { zone: tz }).toUTC().toISO()));
  return expand(rows, from, to, tz).map((o) => ({ id: o.event.id, title: o.event.title, category: o.event.category, location: o.event.location, all_day: o.event.all_day, status: o.event.status, publish_at: o.event.publish_at, recurring: o.event.recurrence !== 'none', featured: o.event.is_featured, date: o.date, start: o.start, end: o.end, cancelled: o.cancelled, moved: Boolean(o.moved), note: o.note, poster: o.event.media[0]?.asset?.thumb_url }));
}
const events = express.Router(); adminRoutes.use('/events', allow('events'), events);
events.param('id', (_req, _res, next, v) => next(uuid.safeParse(v).success ? undefined : httpError(404, 'That event was not found.')));
events.get('/categories', async (req, res) => res.json(await must(req.staff.db.from('event_categories').select('*').order('sort_order'))));
events.get('/calendar', async (req, res) => { const q = parse(z.object({ from: dateOnly, to: dateOnly }), req.query); res.json(await occurrences(req.staff.db, q.from, q.to)); });
events.get('/archived', async (req, res) => res.json(await must(req.staff.db.from('events').select('id,title,starts_at,recurrence').eq('status', 'archived').order('starts_at', { ascending: false }).limit(100))));
events.get('/:id', async (req, res) => { const e = await must(req.staff.db.from('events').select(eventSelect).eq('id', req.params.id).maybeSingle()); if (!e) throw httpError(404, 'That event was not found.'); res.json(e); });

async function saveEvent(req, eventId) {
  const tz = await timezone();
  const { poster_id: poster, ...v } = parse(z.object({ title: need('A title'), description: text(5000), category: need('A category', 40), location: text(300), starts_at: time(tz, 'The start'), ends_at: optionalTime(tz, 'The end'), all_day: z.boolean(),
    status: z.enum(['draft', 'published', 'cancelled', 'archived']), publish_at: optionalTime(tz, 'The publishing time'), is_public: z.boolean(), is_featured: z.boolean(), link_url: link, link_label: text(80).nullish(),
    recurrence: z.enum(['none', 'daily', 'weekly', 'monthly_date', 'monthly_weekday']), recur_interval: z.coerce.number().int().min(1).max(12), recur_until: optionalDate, reminder_enabled: z.boolean(), reminder_emails: z.array(email).max(50, 'Up to 50 reminder addresses.'), poster_id: id }), req.body);
  if (v.ends_at && v.ends_at < v.starts_at) throw httpError(400, 'The event ends before it starts.');
  if (v.recurrence !== 'none' && v.recur_until && v.recur_until < DateTime.fromISO(v.starts_at, { zone: tz }).toISODate()) throw httpError(400, 'The last repeat is before the first date.');
  const { db } = req.staff;
  const saved = eventId ? await must(db.from('events').update(v).eq('id', eventId).select('id').maybeSingle()) : await must(db.from('events').insert(v).select('id').single());
  if (!saved) throw httpError(404, 'That event was not found.');
  if (poster !== undefined) {
    if (poster) await must(db.from('event_media').upsert({ event_id: saved.id, media_id: poster, sort_order: 0 }));
    const others = db.from('event_media').delete().eq('event_id', saved.id);
    await must(poster ? others.neq('media_id', poster) : others);
  }
  invalidate();
  return saved;
}
events.post('/', async (req, res) => res.status(201).json(await saveEvent(req)));
events.put('/:id', async (req, res) => res.json(await saveEvent(req, req.params.id)));
events.delete('/:id', async (req, res) => { await must(req.staff.db.from('events').delete().eq('id', req.params.id)); invalidate(); res.json({ ok: true }); });
events.put('/:id/dates/:date', async (req, res) => {
  const tz = await timezone(); const date = parse(dateOnly, req.params.date);
  const v = parse(z.object({ is_cancelled: z.boolean(), new_starts_at: optionalTime(tz, 'The new start'), new_ends_at: optionalTime(tz, 'The new end'), note: text(300).optional().default('') }), req.body);
  if (!v.is_cancelled && !v.new_starts_at) throw httpError(400, 'Enter the new date and time.');
  if (v.new_ends_at && v.new_ends_at < v.new_starts_at) throw httpError(400, 'The event ends before it starts.');
  await must(req.staff.db.from('event_exceptions').upsert({ event_id: req.params.id, occurrence_date: date, ...v }, { onConflict: 'event_id,occurrence_date' }));
  invalidate(); res.json({ ok: true });
});
events.delete('/:id/dates/:date', async (req, res) => { await must(req.staff.db.from('event_exceptions').delete().eq('event_id', req.params.id).eq('occurrence_date', parse(dateOnly, req.params.date))); invalidate(); res.json({ ok: true }); });

// ---------------------------------------------------------------- users
const users = express.Router(); adminRoutes.use('/users', allow('users'), users);
users.param('id', (_req, _res, next, v) => next(uuid.safeParse(v).success ? undefined : httpError(404, 'That person was not found.')));
users.get('/', async (req, res) => {
  const { db } = req.staff;
  const [profiles, invitations, roles] = await Promise.all([must(db.from('profiles').select('*').order('full_name')), must(db.from('invitations').select('id,email,full_name,role,expires_at,created_at').is('accepted_at', null).is('revoked_at', null).order('created_at', { ascending: false })), must(db.from('roles').select('*').order('sort_order'))]);
  res.json({ profiles, invitations, roles, canAssignPrivileged: req.staff.can('users.privileged') });
});
async function invite(req, person) {
  const { db } = req.staff;
  if ((await must(db.from('profiles').select('id').eq('email', person.email))).length) throw httpError(409, 'That person already has an account.');
  const role = await must(db.from('roles').select('label').eq('key', person.role).maybeSingle());
  if (!role) throw httpError(400, 'Choose a role.');
  const token = newToken();
  // The token hash cannot be read back, so nothing is selected here.
  const saved = await db.from('invitations').insert({ ...person, token_hash: hashToken(token), invited_by: req.staff.id }).select('id').single();
  if (saved.error?.code === '42501') throw httpError(403, 'Only a Super Admin can give someone that role.');
  const { id: created } = await must(Promise.resolve(saved));
  await must(db.from('invitations').update({ revoked_at: new Date().toISOString() }).eq('email', person.email).neq('id', created).is('accepted_at', null).is('revoked_at', null));
  const url = `${config.publicUrl}/admin#/accept/${token}`;
  await queueEmail('staff_invitation', person.email, { name: person.full_name, inviter: req.staff.name, role: role.label }, url);
  tick();
  return { link: url, emailed: Boolean(config.resendKey) };
}
users.post('/invite', async (req, res) => res.status(201).json(await invite(req, parse(z.object({ full_name: need('A name', 120).min(2, 'A name is needed.'), email, role: need('A role', 40) }), req.body))));
users.post('/invitations/:id/resend', async (req, res) => {
  const old = await must(req.staff.db.from('invitations').select('email,full_name,role').eq('id', req.params.id).is('accepted_at', null).maybeSingle());
  if (!old) throw httpError(404, 'That invitation was not found.');
  res.json(await invite(req, old));
});
users.delete('/invitations/:id', async (req, res) => { const r = await must(req.staff.db.from('invitations').update({ revoked_at: new Date().toISOString() }).eq('id', req.params.id).is('accepted_at', null).select('id')); if (!r.length) throw httpError(403, 'Only a Super Admin can change that invitation.'); res.json({ ok: true }); });
users.patch('/:id', async (req, res) => {
  const v = parse(z.object({ full_name: need('A name', 120), role: need('A role', 40), status: z.enum(['active', 'suspended']) }).partial(), req.body);
  if (!Object.keys(v).length) throw httpError(400, 'There was nothing to change.');
  const { data, error } = await req.staff.db.from('profiles').update(v).eq('id', req.params.id).select('id,status').maybeSingle();
  if (error?.code === '42501' && error.message.startsWith('new row')) throw httpError(403, 'Only a Super Admin can give someone that role.');
  if (error) throw Object.assign(new Error(error.message), { code: error.code, supabase: true });
  if (!data) throw httpError(403, 'Only a Super Admin can change that account.');
  // The profile change above already cut off access. This also ends their sessions.
  if (v.status) {
    await staffAccount(v.status === 'suspended' ? 'suspend' : 'restore', { userId: data.id });
    if (v.status === 'suspended') await must(server.rpc('end_sessions', { p_user: data.id }));
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------- email templates and settings
const templates = express.Router(); adminRoutes.use('/templates', allow('communications'), templates);
const templateFields = z.object({ subject: need('A subject', 200), heading: need('A heading', 200), body: need('A message', 5000), button_label: text(60) });
const sample = { name: 'Mary Johnson', inviter: 'Bishop Taylor', role: 'Content Editor', visit_date: ' on Sunday, January 3', guests: 2, kind: 'message', event: 'Sunday Worship Service', when: 'on Sunday, January 3 at 10:45 AM', location: ' at 13010 8th Street, Bowie', title: 'Call Mary Johnson' };
templates.get('/', async (req, res) => res.json(await must(req.staff.db.from('email_templates').select('*').order('label'))));
templates.post('/preview', async (req, res) => { const t = parse(templateFields, req.body); res.json(renderEmail(t, sample, 'https://www.crossfireworshipcenter.org/')); });
templates.patch('/:key', async (req, res) => {
  const r = await must(req.staff.db.from('email_templates').update(parse(templateFields, req.body)).eq('key', String(req.params.key)).select('key'));
  if (!r.length) throw httpError(404, 'That template was not found.');
  res.json({ ok: true });
});

const settings = express.Router(); adminRoutes.use('/settings', allow('settings'), settings);
const emails = z.array(email).max(20, 'Up to 20 addresses.');
const settingSchemas = { timezone: z.string().refine((v) => DateTime.now().setZone(v).isValid, 'That time zone is not known.'), reply_to: z.union([email, z.literal('')]), notify_membership: emails, notify_visitors: emails, notify_messages: emails, reminder_hours: z.coerce.number().int().min(1, 'Reminders need at least 1 hour.').max(168, 'Reminders can go out at most 7 days ahead.') };
settings.get('/', async (req, res) => {
  const rows = await must(req.staff.db.from('site_settings').select('key,value'));
  const waiting = await must(server.from('email_logs').select('id', { count: 'exact', head: true }).eq('status', 'queued'));
  res.json({ values: Object.fromEntries(rows.map((r) => [r.key, r.value])),
    integrations: req.staff.can('integrations') ? { email: Boolean(config.resendKey), from: config.mailFrom, webhook: Boolean(config.resendWebhookSecret), publicUrl: config.publicUrl, waiting: waiting.count } : null });
});
settings.patch('/', async (req, res) => {
  const v = parse(z.strictObject(settingSchemas).partial(), req.body);
  for (const [key, value] of Object.entries(v)) await must(req.staff.db.from('site_settings').update({ value, updated_by: req.staff.id }).eq('key', key));
  invalidate(); res.json({ ok: true });
});
settings.post('/test-email', allow('integrations'), async (req, res) => {
  if (!config.resendKey) throw httpError(409, 'Email is not connected yet. Add RESEND_API_KEY in Railway first.');
  await queueEmail('test_message', req.staff.email); tick();
  res.json({ message: `A test is on its way to ${req.staff.email}. Check Communications for the result.` });
});
