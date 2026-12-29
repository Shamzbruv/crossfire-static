import { html, useEffect, useRef, useState } from '/admin/vendor/htm-preact.js';
export { html, useEffect, useRef, useState };

// ---- Talking to the server
export async function api(method, path, body) {
  const form = body instanceof FormData;
  let r;
  try {
    r = await fetch(`/api${path}`, { method, headers: { 'x-requested-with': 'crossfire-admin', ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('The server could not be reached. Check your connection and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path.startsWith('/admin')) window.dispatchEvent(new Event('signed-out'));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: r.status });
  return data;
}
export const get = (p) => api('GET', p); export const post = (p, b = {}) => api('POST', p, b); export const put = (p, b) => api('PUT', p, b); export const patch = (p, b) => api('PATCH', p, b); export const del = (p) => api('DELETE', p);

/** Loads data; `reload` fetches it again without clearing the screen. */
export function useLoad(path) {
  const [state, set] = useState({ data: null, error: null }); const [n, bump] = useState(0);
  useEffect(() => {
    if (!path) return; let live = true;
    get(path).then((data) => live && set({ data, error: null, path }), (error) => live && set({ data: null, error, path }));
    return () => { live = false; };
  }, [path, n]);
  return { ...(state.path === path ? state : { data: null, error: null }), reload: () => bump((x) => x + 1) };
}

// ---- Moving around. Unsaved edits are never lost without asking.
let dirty = false;
export const setDirty = (v) => { dirty = v; };
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
export function useRoute() {
  const read = () => location.hash.replace(/^#/, '') || '/';
  const [route, set] = useState(read);
  useEffect(() => {
    let current = location.hash;
    const change = () => {
      if (location.hash === current) return;
      if (dirty && !confirm('You have changes that are not saved. Leave without saving?')) { history.replaceState(null, '', current || '#/'); return; }
      dirty = false; current = location.hash; set(read()); window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', change); return () => window.removeEventListener('hashchange', change);
  }, []);
  return route;
}
export const go = (path) => { location.hash = path; };

// ---- Dates, always in church time
let zone = 'America/New_York'; export const setZone = (z) => { zone = z; };
const fmt = (o) => (iso) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: zone, ...o }).format(new Date(iso)) : '');
export const dateTime = fmt({ month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const dateText = fmt({ month: 'short', day: 'numeric', year: 'numeric' }); export const clock = fmt({ hour: 'numeric', minute: '2-digit' }); export const longDate = fmt({ weekday: 'long', month: 'long', day: 'numeric' });
export const month3 = fmt({ month: 'short' }); export const dayNo = fmt({ day: 'numeric' });
/** A plain date such as 2027-01-03, which has no time zone. */
export const plainDate = (d) => (d ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`)) : '');
export const dayKey = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
/** ISO time to the value of a date-and-time box, in church time. */
export function toInput(iso) {
  if (!iso) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// ---- Messages
let push = () => {};
export const toast = (text, bad) => push({ text, bad, id: Math.random() });
export function Toasts() {
  const [list, set] = useState([]);
  push = (t) => { set((l) => [...l, t]); setTimeout(() => set((l) => l.filter((x) => x.id !== t.id)), t.bad ? 7000 : 3500); };
  return html`<div class="toasts" role="status">${list.map((t) => html`<div key=${t.id} class=${`toast ${t.bad ? 'bad' : ''}`}>${t.text}</div>`)}</div>`;
}
/** Runs a task, showing a message for how it went. Resolves to true if it worked. */
export async function attempt(task, done) { try { await task(); if (done) toast(done); return true; } catch (e) { if (e.status !== 401) toast(e.message, true); return false; } }

// ---- Pieces
const shapes = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10', page: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7', horn: 'M4 10v4h4l8 5V5L8 10zM19 9v6', calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01', album: 'M7 3h14v14H7zM3 7v14h14', join: 'M9 12a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M19 8v6M16 11h6',
  visitor: 'M12 21s-7-6-7-11a7 7 0 0114 0c0 5-7 11-7 11zM12 12a2 2 0 100-4 2 2 0 000 4z', message: 'M4 5h16v12H9l-5 4z', mail: 'M3 6h18v12H3zM3 7l9 7 9-7', users: 'M8 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2 20c0-4 2.500-6 6-6s6 2 6 6M16 4.500a3.500 3.500 0 010 6.500M17 14c3 .5 5 2.500 5 6', log: 'M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z', gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3',
  bell: 'M6 16V11a6 6 0 0112 0v5l2 2H4zM10 21h4', menu: 'M4 6h16M4 12h16M4 18h16', x: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 100-6 3 3 0 000 6z',
};
export const Icon = ({ name }) => html`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d=${shapes[name]} /></svg>`;
export const IconButton = ({ icon, label, ...p }) => html`<button type="button" class="btn plain" title=${label} aria-label=${label} ...${p}><${Icon} name=${icon} /></button>`;
export const Head = ({ title, text, back, children }) => html`<div class="head">${back && html`<a class="btn plain" href=${`#${back}`} aria-label="Back"><${Icon} name="left" /></a>`}<div><h1>${title}</h1>${text && html`<p>${text}</p>`}</div><div class="row">${children}</div></div>`;
export const Loading = ({ of }) => (of.error ? html`<div class="note bad">${of.error.message} <button class="btn plain" onClick=${of.reload}>Try again</button></div>` : html`<p class="empty">Loading…</p>`);
export const Empty = ({ text, children }) => html`<div class="empty"><p>${text}</p>${children}</div>`;

const tones = { good: ['published', 'accepted', 'active', 'sent', 'delivered', 'visited', 'confirmed', 'live'], warn: ['pending', 'new', 'scheduled', 'draft', 'queued', 'sending', 'draft changes'], bad: ['declined', 'cancelled', 'failed', 'bounced', 'complained', 'suspended'], off: ['archived', 'closed', 'withdrawn', 'no_show', 'ended', 'expired'] };
export const words = (s) => { const t = String(s || '').replace(/_/g, ' '); return t[0] ? t[0].toUpperCase() + t.slice(1) : ''; };
export const Pill = ({ status }) => html`<span class=${`pill ${Object.keys(tones).find((k) => tones[k].includes(status)) || ''}`}>${words(status)}</span>`;
/** Draft, scheduled, live or ended, worked out from the status and dates. */
export const phase = (x) => (x.status !== 'published' ? x.status : x.publish_at && new Date(x.publish_at) > new Date() ? 'scheduled' : x.expires_at && new Date(x.expires_at) < new Date() ? 'ended' : 'published');

export const Field = ({ label, hint, children, wide }) => html`<label class=${`field ${wide ? 'wide' : ''}`}>${label}${children}${hint && html`<small>${hint}</small>`}</label>`;
export const Input = ({ label, hint, wide, value, onChange, ...p }) => html`<${Field} label=${label} hint=${hint} wide=${wide}><input value=${value ?? ''} onInput=${(e) => onChange(e.target.value)} ...${p} /><//>`;
export const Area = ({ label, hint, wide, value, onChange, ...p }) => html`<${Field} label=${label} hint=${hint} wide=${wide}><textarea value=${value ?? ''} onInput=${(e) => onChange(e.target.value)} ...${p}></textarea><//>`;
export const Select = ({ label, hint, wide, value, onChange, options, ...p }) => html`<${Field} label=${label} hint=${hint} wide=${wide}><select value=${value ?? ''} onChange=${(e) => onChange(e.target.value)} ...${p}>${options.map(([v, t]) => html`<option value=${v} selected=${v === (value ?? '')}>${t}</option>`)}</select><//>`;
export const Check = ({ label, hint, checked, onChange }) => html`<label class="check"><input type="checkbox" checked=${checked} onChange=${(e) => onChange(e.target.checked)} /><span>${label}${hint && html`<small>${hint}</small>`}</span></label>`;

export function Modal({ title, onClose, big, children }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog ref=${ref} class=${big ? 'big' : ''} aria-label=${title} onCancel=${(e) => { if (e.target === ref.current) { e.preventDefault(); onClose(); } }}><div><header><h2>${title}</h2><span class="right"><${IconButton} icon="x" label="Close" onClick=${onClose} /></span></header>${children}</div></dialog>`;
}
/** A button that shows it is working and cannot be pressed twice. */
export function Action({ onClick, kind = '', children, confirm: ask, ...p }) {
  const [busy, set] = useState(false);
  const run = async () => { if (ask && !confirm(ask)) return; set(true); try { await onClick(); } finally { set(false); } };
  return html`<button type="button" class=${`btn ${kind}`} disabled=${busy} onClick=${run} ...${p}>${children}</button>`;
}
export function useSearch() { const [text, set] = useState(''); const [q, setQ] = useState(''); useEffect(() => { const t = setTimeout(() => setQ(text), 300); return () => clearTimeout(t); }, [text]); return [q, html`<input class="search" type="search" placeholder="Search" aria-label="Search" value=${text} onInput=${(e) => set(e.target.value)} />`]; }
export const Pager = ({ page, setPage, data }) => (data.count > data.pageSize ? html`<div class="row" style="margin-top:12px"><button class="btn" disabled=${page === 0} onClick=${() => setPage(page - 1)}>Previous</button><span class="muted small num">${page * data.pageSize + 1}–${Math.min(data.count, (page + 1) * data.pageSize)} of ${data.count}</span><button class="btn" disabled=${(page + 1) * data.pageSize >= data.count} onClick=${() => setPage(page + 1)}>Next</button></div>` : null);

// ---- Images
export const categories = [['general', 'General'], ['poster', 'Posters'], ['gallery', 'Gallery'], ['people', 'People'], ['ministry', 'Ministries'], ['hero', 'Banners']];
export function Uploader({ category, onDone, single }) {
  const [over, setOver] = useState(false); const [left, setLeft] = useState(0);
  const send = async (files) => {
    const list = [...files].slice(0, single ? 1 : 30); setLeft(list.length); const done = [];
    for (const f of list) {
      const body = new FormData(); body.append('category', category || 'general'); body.append('file', f);
      try { done.push(await post('/admin/media', body)); } catch (e) { toast(`${f.name}: ${e.message}`, true); }
      setLeft((n) => n - 1);
    }
    if (done.length) { toast(done.length === 1 ? 'Image uploaded' : `${done.length} images uploaded`); onDone(done); }
  };
  return html`<label class=${`drop ${over ? 'over' : ''}`} onDragOver=${(e) => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)} onDrop=${(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); }}>
    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple=${!single} disabled=${left > 0} onChange=${(e) => { send(e.target.files); e.target.value = ''; }} />
    ${left ? `Uploading… ${left} to go` : html`<strong>Choose ${single ? 'an image' : 'images'}</strong> or drop ${single ? 'it' : 'them'} here<br /><span class="small">JPG, PNG, WebP or GIF, up to 15 MB each. Large photos are made smaller for you.</span>`}</label>`;
}
export function MediaPicker({ onPick, onClose, category = '', canUpload }) {
  const [cat, setCat] = useState(category); const [q, box] = useSearch(); const [page, setPage] = useState(0);
  const list = useLoad(`/admin/media?category=${cat}&q=${encodeURIComponent(q)}&page=${page}`);
  return html`<${Modal} title="Choose an image" big onClose=${onClose}>
    ${canUpload && html`<${Uploader} single category=${cat || 'general'} onDone=${(d) => onPick(d[0])} />`}
    <div class="row">${box}<select class="search" aria-label="Category" value=${cat} onChange=${(e) => { setCat(e.target.value); setPage(0); }}><option value="">All images</option>${categories.map(([v, t]) => html`<option value=${v}>${t}</option>`)}</select></div>
    ${!list.data ? html`<${Loading} of=${list} />` : list.data.rows.length ? html`<div class="media">${list.data.rows.map((m) => html`<button type="button" key=${m.id} onClick=${() => onPick(m)}><img src=${m.thumb_url} alt=${m.alt_text} loading="lazy" /><span class="name">${m.title}</span></button>`)}</div><${Pager} page=${page} setPage=${setPage} data=${list.data} />` : html`<${Empty} text="No images here yet." />`}
  <//>`;
}
