import { render } from '/admin/vendor/htm-preact.js';
import { Announcements, ContentEdit, ContentList, Gallery, Media } from './content.js';
import { EventEdit, Events } from './events.js';
import { Activity, Communications, Dashboard, Settings, Users } from './office.js';
import { PeopleList, PersonDetail } from './people.js';
import { Empty, Icon, IconButton, Input, Toasts, dateTime, get, go, html, post, setDirty, setZone, toast, useEffect, useRoute, useState } from './ui.js';

const modules = [
  ['/', 'Dashboard', 'home', null], ['/content', 'Website content', 'page', 'content'], ['/announcements', 'Announcements', 'horn', 'content'], ['/events', 'Calendar and events', 'calendar', 'events'], ['/media', 'Posters and media', 'image', 'media'], ['/gallery', 'Gallery', 'album', 'media'],
  ['/membership', 'Membership', 'join', 'membership'], ['/visitors', 'Visitors', 'visitor', 'visitors'], ['/messages', 'Messages and prayer', 'message', 'messages'], ['/communications', 'Communications', 'mail', 'communications'], ['/users', 'Users', 'users', 'users'], ['/activity', 'Activity log', 'log', 'audit'], ['/settings', 'Settings', 'gear', 'settings'],
];

// ---- Signing in and account links
function Gate({ title, text, fields, submit, action, foot }) {
  const [v, setV] = useState({}); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const go1 = async (e) => { e.preventDefault(); setBusy(true); setError(''); try { await action(v); } catch (x) { setError(x.message); } setBusy(false); };
  return html`<main class="gate"><form class="stack" onSubmit=${go1}><img class="logo" src="/images/logo.png" alt="" /><div><h1>${title}</h1>${text && html`<p class="muted">${text}</p>`}</div>${error && html`<div class="note bad" role="alert">${error}</div>`}
    ${fields.map(([k, label, p]) => html`<${Input} key=${k} label=${label} value=${v[k]} onChange=${(x) => setV({ ...v, [k]: x })} required ...${p} />`)}${fields.length > 0 && html`<button class="btn primary" disabled=${busy}>${busy ? 'One moment…' : submit}</button>`}${foot}</form></main>`;
}
const newPassword = [['password', 'Choose a password', { type: 'password', autocomplete: 'new-password', minlength: 10, hint: 'At least 10 characters. A few unrelated words work well.' }], ['again', 'Type it again', { type: 'password', autocomplete: 'new-password' }]];
const same = (v) => { if (v.password !== v.again) throw new Error('The two passwords are not the same.'); };
const back = html`<a href="#/">Back to sign in</a>`;

function Login({ onDone }) {
  return html`<${Gate} title="Crossfire Administration" text="Sign in with your church email address." submit="Sign in" fields=${[['email', 'Email address', { type: 'email', autocomplete: 'username' }], ['password', 'Password', { type: 'password', autocomplete: 'current-password' }]]} action=${async (v) => { await post('/auth/login', v); onDone(); }} foot=${html`<a href="#/forgot">Forgot your password?</a>`} />`;
}
function Forgot() { const [done, set] = useState(''); return done ? html`<${Gate} title="Check your email" text=${done} fields=${[]} foot=${back} />` : html`<${Gate} key="f" title="Reset your password" text="We will email you a link." submit="Send link" fields=${[['email', 'Email address', { type: 'email', autocomplete: 'username' }]]} action=${async (v) => set((await post('/auth/forgot', v)).message)} foot=${back} />`; }
const finish = async (email, password, onDone, message) => { await post('/auth/login', { email, password }); toast(message); history.replaceState(null, '', '#/'); onDone(); };
function Accept({ token, onDone }) {
  const [who, set] = useState(null); const [error, setError] = useState('');
  useEffect(() => { post('/auth/invitation', { token }).then(set, (e) => setError(e.message)); }, [token]);
  if (error) return html`<${Gate} key="e" title="This link does not work" text=${error} fields=${[]} foot=${back} />`; if (!who) return html`<p class="boot">Loading…</p>`;
  return html`<${Gate} title=${`Welcome, ${who.name}`} text=${`You are joining as ${who.role}. You will sign in with ${who.email}.`} submit="Create my account" fields=${newPassword} action=${async (v) => { same(v); const r = await post('/auth/accept', { token, password: v.password }); await finish(r.email, v.password, onDone, 'Your account is ready'); }} />`;
}
const Reset = ({ token }) => html`<${Gate} title="Choose a new password" submit="Save password" fields=${newPassword} action=${async (v) => { same(v); await post('/auth/reset', { token, password: v.password }); toast('Password changed. Please sign in.'); go('/'); }} foot=${back} />`;
function Setup({ token, onDone }) {
  const [needed, set] = useState(null); useEffect(() => { get('/auth/setup').then((r) => set(r.needed), () => set(false)); }, []); if (needed === null) return html`<p class="boot">Loading…</p>`;
  if (!needed) return html`<${Gate} key="d" title="Setup is complete" text="The first account has already been created." fields=${[]} foot=${back} />`;
  return html`<${Gate} title="Create the first account" text="This person becomes the Super Admin, with full control." submit="Create account" fields=${[['full_name', 'Your name', { autocomplete: 'name' }], ['email', 'Email address', { type: 'email', autocomplete: 'username' }], ...newPassword]} action=${async (v) => { same(v); await post('/auth/setup', { token, full_name: v.full_name, email: v.email, password: v.password }); await finish(v.email, v.password, onDone, 'Welcome to your portal'); }} />`;
}

// ---- Frame
function Bell({ me }) {
  const [open, setOpen] = useState(false); const [list, setList] = useState(null); const [unread, setUnread] = useState(me.unread);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) get('/admin/me').then((m) => setUnread(m.unread), () => {}); }, 60_000); return () => clearInterval(t); }, []);
  const show = async () => { if (open) return setOpen(false); setOpen(true); try { setList(await get('/admin/notifications')); if (unread) { await post('/admin/notifications/read'); setUnread(0); } } catch (e) { toast(e.message, true); } };
  return html`<div class="menu"><button class="btn plain" aria-label=${`Notifications${unread ? `, ${unread} new` : ''}`} aria-expanded=${open} onClick=${show}><${Icon} name="bell" />${unread > 0 && html`<span class="badge">${unread}</span>`}</button>${open && html`<div class="pop">${!list ? html`<p class="empty">Loading…</p>` : list.length ? list.map((n) => html`<a key=${n.id} class=${n.read_at ? '' : 'unread'} href=${`#${n.link || '/'}`} onClick=${() => setOpen(false)}>${n.title}<div class="small muted">${dateTime(n.created_at)}</div></a>`) : html`<p class="empty">Nothing new.</p>`}</div>`}</div>`;
}
function Page({ route, me }) {
  const [, a, b, c] = route.split('/'); const mod = modules.find(([p]) => p === `/${a}`);
  if (!mod) return html`<${Empty} text="That page does not exist." />`; if (mod[3] && !me.permissions.includes(mod[3])) return html`<${Empty} text="Your role does not include this. Ask an administrator if you need it." />`;
  if (a === '') return html`<${Dashboard} me=${me} />`; if (a === 'content') return b ? html`<${ContentEdit} key=${b} id=${b} me=${me} />` : html`<${ContentList} />`; if (a === 'announcements') return html`<${Announcements} />`; if (a === 'events') return b ? html`<${EventEdit} key=${route} id=${b} date=${c} me=${me} />` : html`<${Events} />`; if (a === 'media') return html`<${Media} />`; if (a === 'gallery') return html`<${Gallery} />`;
  if (['membership', 'visitors', 'messages'].includes(a)) return b ? html`<${PersonDetail} key=${route} kind=${a} id=${b} me=${me} />` : html`<${PeopleList} key=${a} kind=${a} me=${me} />`;
  return html`<${{ communications: Communications, users: Users, activity: Activity, settings: Settings }[a]} me=${me} />`;
}
function Shell({ me, route, onOut }) {
  const [narrow, setNarrow] = useState(localStorage.getItem('cf-narrow') === '1'); const [open, setOpen] = useState(false); const [menu, setMenu] = useState(false); useEffect(() => { setOpen(false); setMenu(false); }, [route]); const here = `/${route.split('/')[1]}`;
  const out = async () => { try { await post('/auth/logout'); } catch { /* the cookies may already be gone */ } setDirty(false); onOut(); };
  return html`<div class=${`shell ${narrow ? 'narrow' : ''} ${open ? 'open' : ''}`}><button class="scrim" aria-label="Close menu" onClick=${() => setOpen(false)}></button>
    <aside class="side"><div class="brand"><img src="/images/logo.png" alt="" /><div>Crossfire<small>Administration</small></div></div><nav class="nav" aria-label="Modules">${modules.filter((m) => !m[3] || me.permissions.includes(m[3])).map(([p, t, i]) => html`<a key=${p} href=${`#${p}`} class=${here === p ? 'on' : ''} aria-current=${here === p ? 'page' : null} title=${t}><${Icon} name=${i} /><span>${t}</span></a>`)}</nav><button class="collapse" aria-label=${narrow ? 'Widen menu' : 'Narrow menu'} onClick=${() => { localStorage.setItem('cf-narrow', narrow ? '0' : '1'); setNarrow(!narrow); }}><${Icon} name=${narrow ? 'right' : 'left'} /><span>Collapse</span></button></aside>
    <div style="min-width:0"><header class="top"><span class="only-small"><${IconButton} icon="menu" label="Menu" onClick=${() => setOpen(true)} /></span><a class="btn plain" href="/" target="_blank" rel="noopener">View website</a><span class="right"></span><${Bell} me=${me} /><div class="menu"><button class="btn plain" aria-expanded=${menu} onClick=${() => setMenu(!menu)}><span class="who">${me.name}</span><${Icon} name="down" /></button>${menu && html`<div class="pop" style="width:240px"><p class="small muted" style="padding:6px 10px;overflow-wrap:anywhere">${me.email}<br />${me.roleLabel}</p><button onClick=${out}>Sign out</button></div>`}</div></header><main class="main" key=${route}><${Page} route=${route} me=${me} /></main></div></div>`;
}

function App() {
  const route = useRoute(); const [me, setMe] = useState(undefined);
  const load = () => get('/admin/me').then((m) => { setZone(m.timezone); setMe(m); }, (e) => { if (e.status === 401) setMe(null); else { setMe(null); toast(e.message, true); } });
  useEffect(() => { load(); const out = () => { setDirty(false); setMe(null); }; window.addEventListener('signed-out', out); return () => window.removeEventListener('signed-out', out); }, []);
  const [, a, token] = route.split('/'); let view;
  if (a === 'accept') view = html`<${Accept} token=${token} onDone=${() => { location.reload(); }} />`; else if (a === 'reset') view = html`<${Reset} token=${token} />`; else if (a === 'setup') view = html`<${Setup} token=${token} onDone=${() => { location.reload(); }} />`; else if (me === undefined) view = html`<p class="boot">Loading…</p>`; else if (!me) view = a === 'forgot' ? html`<${Forgot} />` : html`<${Login} onDone=${load} />`; else view = html`<${Shell} me=${me} route=${route} onOut=${() => { setMe(null); history.replaceState(null, '', '#/'); }} />`;
  return html`${view}<${Toasts} />`;
}
document.getElementById('app').textContent = '';
render(html`<${App} />`, document.getElementById('app'));
