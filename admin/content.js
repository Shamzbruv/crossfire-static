import { Action, Area, Check, Empty, Head, Icon, IconButton, Input, Loading, MediaPicker, Modal, Pill, Select, attempt, categories, Uploader, dateText, dateTime, del, get, go, html, patch, phase, post, put, setDirty, toInput, toast, useEffect, useLoad, useSearch, useState, Pager, Field } from './ui.js';

// ---------------------------------------------------------------- website sections
export function ContentList() {
  const list = useLoad('/admin/content');
  if (!list.data) return html`<${Head} title="Website content" /><${Loading} of=${list} />`;
  const groups = Object.groupBy(list.data, (s) => s.group);
  return html`<${Head} title="Website content" text="Changes stay private until you publish them." />
    <div class="stack">${Object.entries(groups).map(([name, items]) => html`<section class="card" key=${name}><header><h2>${name}</h2></header><ul class="list">
      ${items.map((s) => html`<li key=${s.key}><div class="grow"><a href=${`#/content/${s.key}`}>${s.label}</a><div class="small muted">${s.publishedAt ? `Published ${dateText(s.publishedAt)}` : 'Original wording'}</div></div>
        ${s.publishAt ? html`<span class="pill warn">Goes live ${dateTime(s.publishAt)}</span>` : s.hasDraft ? html`<${Pill} status="draft changes" />` : ''}<a class="btn" href=${`#/content/${s.key}`}>Edit</a></li>`)}</ul></section>`)}</div>`;
}

const blank = (fields) => Object.fromEntries(fields.map((f) => [f.key, f.type === 'list' ? [] : f.type === 'image' ? null : f.type === 'choice' ? f.options[0] : '']));
function ImageField({ field, value, onChange, me }) {
  const [open, setOpen] = useState(false);
  return html`<div class="field"><span>${field.label}</span><div class="pick">${value?.url ? html`<img src=${value.url} alt="" />` : html`<div class="none"></div>`}<div class="stack-s" style="flex:1">
      <div class="row"><button type="button" class="btn" onClick=${() => setOpen(true)}>${value?.url ? 'Change' : 'Choose image'}</button>${value?.url && html`<button type="button" class="btn plain" onClick=${() => onChange(null)}>Remove</button>`}</div>
      ${value?.url && html`<input aria-label=${`${field.label}: description for people who cannot see it`} placeholder="Describe the image for people who cannot see it" value=${value.alt} onInput=${(e) => onChange({ ...value, alt: e.target.value })} />`}</div></div>
    ${open && html`<${MediaPicker} canUpload=${me.permissions.includes('media')} onClose=${() => setOpen(false)} onPick=${(m) => { onChange({ url: m.url, alt: m.alt_text || value?.alt || m.title }); setOpen(false); }} />`}</div>`;
}
function ListField({ field, value = [], onChange, me }) {
  const set = (i, v) => onChange(value.map((x, n) => (n === i ? v : x)));
  const move = (i, d) => { const v = [...value]; [v[i], v[i + d]] = [v[i + d], v[i]]; onChange(v); };
  const nameOf = (item, i) => { const f = field.fields.find((x) => x.type !== 'image' && item[x.key]); return f ? String(item[f.key]).slice(0, 70) : `New ${field.itemName}`; };
  return html`<fieldset style="border:0;padding:0;margin:0" class="stack-s"><legend style="font-weight:600;font-size:14px;margin-bottom:6px;padding:0">${field.label}</legend>
    ${value.map((item, i) => html`<div class="item" key=${i}><header><h3>${nameOf(item, i)}</h3>
      <${IconButton} icon="up" label="Move up" disabled=${i === 0} onClick=${() => move(i, -1)} /><${IconButton} icon="down" label="Move down" disabled=${i === value.length - 1} onClick=${() => move(i, 1)} />
      <${IconButton} icon="trash" label=${`Remove ${nameOf(item, i)}`} onClick=${() => onChange(value.filter((_, n) => n !== i))} /></header>
      <div class="stack-s"><${Fields} fields=${field.fields} value=${item} onChange=${(v) => set(i, v)} me=${me} /></div></div>`)}
    <div><button type="button" class="btn" onClick=${() => onChange([...value, blank(field.fields)])}><${Icon} name="plus" />Add ${field.itemName}</button></div></fieldset>`;
}
function Fields({ fields, value, onChange, me }) {
  return fields.map((f) => {
    const p = { label: f.label, value: value[f.key], onChange: (v) => onChange({ ...value, [f.key]: v }) };
    if (f.type === 'list') return html`<${ListField} key=${f.key} field=${f} me=${me} ...${p} />`;
    if (f.type === 'image') return html`<${ImageField} key=${f.key} field=${f} me=${me} ...${p} />`;
    if (f.type === 'choice') return html`<${Select} key=${f.key} ...${p} options=${f.options.map((o) => [o, o])} />`;
    if (f.type === 'long') return html`<${Area} key=${f.key} ...${p} rows=${Math.min(12, Math.max(3, Math.ceil((p.value?.length || 0) / 90)))} hint=${(p.value || '').includes('\n\n') ? 'Leave an empty line between paragraphs.' : ''} />`;
    return html`<${Input} key=${f.key} ...${p} />`;
  });
}
export function ContentEdit({ id, me }) {
  const load = useLoad(`/admin/content/${id}`); const [content, setContent] = useState(null); const [changed, setChanged] = useState(false); const [when, setWhen] = useState(null);
  useEffect(() => { if (load.data) { setContent(load.data.content); setChanged(false); setDirty(false); } }, [load.data]);
  if (!load.data || !content) return html`<${Head} title="Website content" back="/content" /><${Loading} of=${load} />`;
  const s = load.data; const path = `/admin/content/${id}`; const edit = (v) => { setContent(v); setChanged(true); setDirty(true); };
  const save = () => put(`${path}/draft`, { content });
  const act = async (task, done) => { if (await attempt(task, done)) { setDirty(false); load.reload(); return true; } };
  const preview = async () => { const w = window.open('', '_blank'); if (await attempt(async () => { if (changed) await save(); })) { w.location = `${s.page}?preview${s.anchor ? `#${s.anchor}` : ''}`; if (changed) load.reload(); } else w.close(); };
  return html`<${Head} title=${s.label} back="/content"><a class="btn" href=${`${s.page}${s.anchor ? `#${s.anchor}` : ''}`} target="_blank" rel="noopener">View live page</a><//>
    <div class="split"><div class="stack">
      ${s.warning && html`<div class="note warn">${s.warning}</div>`}${s.help && html`<div class="note">${s.help}</div>`}
      ${s.publishAt && html`<div class="note warn">These changes go live on ${dateTime(s.publishAt)}. Saving again cancels the schedule.</div>`}
      <div class="card stack"><${Fields} fields=${s.fields} value=${content} onChange=${edit} me=${me} /></div>
      <div class="savebar"><span class="small muted">${changed ? 'Not saved yet' : s.hasDraft ? 'Draft saved, not published' : 'Matches the live website'}</span><span class="right"></span>
        <${Action} onClick=${preview}><${Icon} name="eye" />Preview<//>
        <${Action} onClick=${() => act(save, 'Draft saved')} disabled=${!changed}>Save draft<//>
        <button class="btn" disabled=${!changed && !s.hasDraft} onClick=${() => setWhen('')}>Schedule</button>
        <${Action} kind="primary" disabled=${!changed && !s.hasDraft} onClick=${() => act(async () => { if (changed) await save(); await post(`${path}/publish`); }, 'Published. The website is updated.')}>Publish<//></div></div>
      <aside class="stack"><section class="card"><header><h2>Earlier versions</h2></header>${s.revisions.length ? html`<ul class="list">${s.revisions.map((r) => html`<li key=${r.id}><div class="grow"><div>${dateTime(r.at)}</div><div class="small muted">${r.original ? 'Original wording' : ''} ${r.by}</div></div><${Action} kind="plain" confirm=${changed || s.hasDraft ? 'This replaces your current draft. Continue?' : ''} onClick=${() => act(() => post(`${path}/restore/${r.id}`), 'Loaded as a draft. Publish it to make it live.')}>Load<//></li>`)}</ul>` : html`<p class="small muted">Each time you publish, that version is kept here.</p>`}</section>
        ${(s.hasDraft || s.customised) && html`<section class="card stack-s"><header style="margin:0"><h2>Start over</h2></header>${s.hasDraft && html`<${Action} confirm="Throw away the draft?" onClick=${() => act(() => post(`${path}/discard`), 'Draft removed')}>Discard draft<//>`}
          ${s.customised && html`<${Action} kind="danger" confirm="Put the website's original wording back now? The current version stays under Earlier versions." onClick=${() => act(() => post(`${path}/original`), 'Original wording is back')}>Use original wording<//>`}</section>`}</aside></div>
    ${when !== null && html`<${Modal} title="Schedule these changes" onClose=${() => setWhen(null)}><${Input} label="Go live at (church time)" type="datetime-local" value=${when} onChange=${setWhen} /><footer><${Action} kind="primary" disabled=${!when} onClick=${async () => { if (await act(async () => { if (changed) await save(); await post(`${path}/publish`, { publish_at: when }); }, 'Scheduled')) setWhen(null); }}>Schedule<//></footer><//>`}`;
}

// ---------------------------------------------------------------- announcements
const newAnnouncement = { title: '', body: '', link_url: '', link_label: '', status: 'published', publish_at: '', expires_at: '', is_pinned: false };
export function Announcements() {
  const [q, box] = useSearch(); const list = useLoad(`/admin/announcements?q=${encodeURIComponent(q)}`); const [edit, setEdit] = useState(null);
  const open = (a) => setEdit({ ...a, publish_at: toInput(a.publish_at), expires_at: toInput(a.expires_at) }); const set = (k) => (v) => setEdit({ ...edit, [k]: v });
  const save = async () => { const { title, body, link_url, link_label, status, publish_at, expires_at, is_pinned } = edit; const v = { title, body, link_url, link_label, status, publish_at, expires_at, is_pinned }; if (await attempt(() => (edit.id ? patch(`/admin/announcements/${edit.id}`, v) : post('/admin/announcements', v)), 'Announcement saved')) { setEdit(null); list.reload(); } };
  return html`<${Head} title="Announcements" text="Shown near the top of the homepage.">${box}<button class="btn primary" onClick=${() => setEdit(newAnnouncement)}><${Icon} name="plus" />New announcement</button><//>
    ${!list.data ? html`<${Loading} of=${list} />` : html`<div class="card flush">${list.data.rows.length ? html`<table class="table"><thead><tr><th>Title</th><th>Status</th><th class="hide-small">Shows from</th><th class="hide-small">Until</th></tr></thead><tbody>${list.data.rows.map((a) => html`<tr key=${a.id} class="click" onClick=${() => open(a)}><td><a href="#/announcements" onClick=${(e) => e.preventDefault()}>${a.title}</a>${a.is_pinned && html` <span class="pill">Pinned</span>`}</td><td><${Pill} status=${phase(a)} /></td><td class="hide-small">${dateTime(a.publish_at) || 'Now'}</td><td class="hide-small">${dateTime(a.expires_at) || 'No end'}</td></tr>`)}</tbody></table>` : html`<${Empty} text="No announcements yet. The homepage hides this section until there is one." />`}</div>`}
    ${edit && html`<${Modal} title=${edit.id ? 'Edit announcement' : 'New announcement'} onClose=${() => setEdit(null)}>
      <${Input} label="Title" value=${edit.title} onChange=${set('title')} maxlength="200" /><${Area} label="Message" value=${edit.body} onChange=${set('body')} />
      <div class="grid2"><${Input} label="Link (optional)" value=${edit.link_url} onChange=${set('link_url')} placeholder="https://" /><${Input} label="Link text" value=${edit.link_label} onChange=${set('link_label')} placeholder="Learn more" />
        <${Input} label="Show from" type="datetime-local" value=${edit.publish_at} onChange=${set('publish_at')} hint="Leave empty to show it now." /><${Input} label="Show until" type="datetime-local" value=${edit.expires_at} onChange=${set('expires_at')} hint="Leave empty to keep it up." />
        <${Select} label="Status" value=${edit.status} onChange=${set('status')} options=${[['draft', 'Draft'], ['published', 'Published'], ['archived', 'Archived']]} /></div><${Check} label="Keep at the top" checked=${edit.is_pinned} onChange=${set('is_pinned')} />
      <footer>${edit.id && html`<${Action} kind="danger" confirm="Delete this announcement?" onClick=${async () => { if (await attempt(() => del(`/admin/announcements/${edit.id}`), 'Deleted')) { setEdit(null); list.reload(); } }}>Delete<//>`}<span class="right"></span><${Action} kind="primary" onClick=${save}>Save<//></footer><//>`}`;
}

// ---------------------------------------------------------------- media library
export function Media() {
  const [cat, setCat] = useState(''); const [archived, setArchived] = useState(false); const [q, box] = useSearch(); const [page, setPage] = useState(0); const [edit, setEdit] = useState(null);
  const list = useLoad(`/admin/media?category=${cat}&archived=${archived ? 1 : ''}&q=${encodeURIComponent(q)}&page=${page}`);
  const open = (m) => setEdit({ ...m, show_from: toInput(m.show_from), expires_at: toInput(m.expires_at) }); const set = (k) => (v) => setEdit({ ...edit, [k]: v }); const path = edit && `/admin/media/${edit.id}`;
  const finish = async (task, done) => { if (await attempt(task, done)) { setEdit(null); list.reload(); } };
  const replace = async (file) => { if (!file) return; const body = new FormData(); body.append('file', file); await finish(() => post(`${path}/replace`, body), 'Replaced everywhere it is used'); };
  return html`<${Head} title="Posters and media" text="One library for every image. A poster can be used in several places without uploading it again.">${box}<//>
    <div class="stack"><${Uploader} category=${cat} onDone=${() => list.reload()} />
    <div class="tabs" style="margin:0"><button class=${!cat && !archived ? 'on' : ''} onClick=${() => { setCat(''); setArchived(false); setPage(0); }}>All</button>${categories.map(([v, t]) => html`<button key=${v} class=${cat === v ? 'on' : ''} onClick=${() => { setCat(v); setArchived(false); setPage(0); }}>${t}</button>`)}<button class=${archived ? 'on' : ''} onClick=${() => { setCat(''); setArchived(true); setPage(0); }}>Archived</button></div>
    ${!list.data ? html`<${Loading} of=${list} />` : list.data.rows.length ? html`<div><div class="media">${list.data.rows.map((m) => html`<button key=${m.id} onClick=${() => open(m)}><img src=${m.thumb_url} alt=${m.alt_text} loading="lazy" /><span class="name">${m.title}</span>${m.is_featured && html`<${Pill} status=${m.expires_at && new Date(m.expires_at) < new Date() ? 'expired' : m.show_from && new Date(m.show_from) > new Date() ? 'scheduled' : 'live'} />`}</button>`)}</div><${Pager} page=${page} setPage=${setPage} data=${list.data} /></div>` : html`<${Empty} text="No images here yet." />`}</div>
    ${edit && html`<${Modal} title="Image details" big onClose=${() => setEdit(null)}><div class="grid2"><div class="stack-s"><img src=${edit.url} alt=${edit.alt_text} style="width:100%;max-height:420px;object-fit:contain;background:var(--wash);border-radius:8px" /><p class="small muted num">${edit.width ? `${edit.width} × ${edit.height}, ` : ''}${edit.size_bytes ? `${Math.round(edit.size_bytes / 1024)} KB` : ''}</p>${edit.events?.length > 0 && html`<p class="small">Used by ${edit.events.map((e) => e.event.title).join(', ')}</p>`}
        <label class="btn">Replace image<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" style="position:absolute;opacity:0;width:1px" onChange=${(e) => replace(e.target.files[0])} /></label></div>
      <div class="stack"><${Input} label="Title" value=${edit.title} onChange=${set('title')} /><${Area} label="Description" hint="Read aloud to people who cannot see the image." value=${edit.alt_text} onChange=${set('alt_text')} rows="2" /><${Select} label="Category" value=${edit.category} onChange=${set('category')} options=${categories} />
        <${Check} label="Show in Posters & Flyers" hint="Displays this image in the posters section of the homepage." checked=${edit.is_featured} onChange=${set('is_featured')} />${edit.is_featured && html`<${Input} label="Show from" type="datetime-local" value=${edit.show_from} onChange=${set('show_from')} /><${Input} label="Stop showing on" type="datetime-local" value=${edit.expires_at} onChange=${set('expires_at')} />`}</div></div>
      <footer><${Action} kind="danger" confirm="Delete this image for good?" onClick=${() => finish(() => del(path), 'Deleted')}>Delete<//><${Action} onClick=${() => finish(() => patch(path, { archived: !edit.archived_at }), edit.archived_at ? 'Restored' : 'Archived')}>${edit.archived_at ? 'Restore' : 'Archive'}<//><span class="right"></span>
        <${Action} kind="primary" onClick=${() => finish(() => patch(path, { title: edit.title, alt_text: edit.alt_text, category: edit.category, is_featured: edit.is_featured, show_from: edit.show_from, expires_at: edit.expires_at }), 'Saved')}>Save<//></footer><//>`}`;
}

// ---------------------------------------------------------------- gallery
export function Gallery() {
  const list = useLoad('/admin/albums'); const [picking, setPicking] = useState(null); const [edit, setEdit] = useState(null);
  const run = async (task, done) => { if (await attempt(task, done)) { list.reload(); return true; } };
  if (!list.data) return html`<${Head} title="Gallery" /><${Loading} of=${list} />`;
  const order = (a) => [...a.items].sort((x, y) => x.sort_order - y.sort_order);
  const shift = (a, i, d) => run(async () => { const items = order(a); [items[i], items[i + d]] = [items[i + d], items[i]]; await Promise.all(items.map((x, n) => (x.sort_order === n ? null : patch(`/admin/album-items/${x.id}`, { sort_order: n })))); });
  const next = (a) => Math.max(-1, ...a.items.map((i) => i.sort_order)) + 1;
  return html`<${Head} title="Gallery" text="Published albums appear on the gallery page."><button class="btn primary" onClick=${() => setEdit({ title: '', description: '', status: 'draft', sort_order: list.data.rows.length + 1 })}><${Icon} name="plus" />New album</button><//>
    <div class="stack">${list.data.rows.map((a) => html`<section class="card" key=${a.id}><header><h2>${a.title}</h2><${Pill} status=${a.status} /><span class="small muted">${a.items.length} ${a.items.length === 1 ? 'photo' : 'photos'}</span><span class="right row"><button class="btn plain" onClick=${() => setEdit(a)}>Edit album</button>
        ${a.status !== 'published' ? html`<${Action} disabled=${!a.items.length} onClick=${() => run(() => patch(`/admin/albums/${a.id}`, { status: 'published' }), 'Album is live')}>Publish<//>` : html`<${Action} onClick=${() => run(() => patch(`/admin/albums/${a.id}`, { status: 'draft' }), 'Album is hidden')}>Unpublish<//>`}</span></header>
      <div class="media">${order(a).map((i, n) => html`<div key=${i.id} class="card" style="padding:0;overflow:hidden"><img src=${i.media.thumb_url} alt=${i.media.alt_text} loading="lazy" /><div style="padding:6px"><input class="search" aria-label="Caption" placeholder="Caption" value=${i.caption} onChange=${(e) => run(() => patch(`/admin/album-items/${i.id}`, { caption: e.target.value }), 'Caption saved')} /><div class="row" style="gap:0;flex-wrap:nowrap"><${IconButton} icon="left" label="Move earlier" disabled=${n === 0} onClick=${() => shift(a, n, -1)} /><${IconButton} icon="right" label="Move later" disabled=${n === a.items.length - 1} onClick=${() => shift(a, n, 1)} /><span class="right"></span><${IconButton} icon="trash" label="Take out of album" onClick=${() => run(() => del(`/admin/album-items/${i.id}`))} /></div></div></div>`)}</div>
      <div class="row" style="margin-top:12px"><button class="btn" onClick=${() => setPicking(a)}><${Icon} name="plus" />Add from library</button></div></section>`)}</div>
    ${picking && html`<${MediaPicker} canUpload category="gallery" onClose=${() => setPicking(null)} onPick=${async (m) => { const a = list.data.rows.find((x) => x.id === picking.id); if (a.items.some((i) => i.media.id === m.id)) return toast('That photo is already in this album', true); if (await run(() => post('/admin/album-items', { album_id: a.id, media_id: m.id, caption: '', sort_order: next(a) }), 'Photo added')) setPicking(null); }} />`}
    ${edit && html`<${Modal} title=${edit.id ? 'Edit album' : 'New album'} onClose=${() => setEdit(null)}><${Input} label="Name" value=${edit.title} onChange=${(v) => setEdit({ ...edit, title: v })} /><${Area} label="Description" value=${edit.description} onChange=${(v) => setEdit({ ...edit, description: v })} /><${Input} label="Position" type="number" min="0" value=${edit.sort_order} onChange=${(v) => setEdit({ ...edit, sort_order: v })} hint="Lower numbers come first." />
      <footer>${edit.id && html`<${Action} kind="danger" confirm="Delete this album? Its photos stay in the media library." onClick=${async () => { if (await run(() => del(`/admin/albums/${edit.id}`), 'Album deleted')) setEdit(null); }}>Delete<//>`}<span class="right"></span><${Action} kind="primary" onClick=${async () => { const v = { title: edit.title, description: edit.description, status: edit.status, sort_order: Number(edit.sort_order) || 0 }; if (await run(() => (edit.id ? patch(`/admin/albums/${edit.id}`, v) : post('/admin/albums', v)), 'Album saved')) setEdit(null); }}>Save<//></footer><//>`}`;
}
