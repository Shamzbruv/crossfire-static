// Dynamic parts of the public website: announcements, events, calendar, posters
// and forms. The server embeds the first set of data in the page itself.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null && c !== ''));
    return node;
  };
  const icon = (name) => el('i', { className: `fa-solid ${name}`, ariaHidden: 'true' });

  document.querySelectorAll('[data-year]').forEach((n) => { n.textContent = new Date().getFullYear(); });

  const seed = $('cms-data');
  const data = seed ? JSON.parse(seed.textContent) : { events: [], posters: [], announcements: [], timezone: 'America/New_York' };

  // ---- Dates are always shown in church time, wherever the visitor is.
  const tz = data.timezone;
  const fmt = (options) => { const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, ...options }); return (iso) => f.format(new Date(iso)); };
  const shortDate = fmt({ month: 'short', day: '2-digit' });
  const longDate = fmt({ weekday: 'long', month: 'long', day: 'numeric' });
  const clock = fmt({ hour: 'numeric', minute: '2-digit' });
  const dayKeyOf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const dayKey = (iso) => dayKeyOf.format(new Date(iso));
  const when = (e) => (e.all_day ? 'All day' : clock(e.start) + (e.end ? ` – ${clock(e.end)}` : ''));

  // ---- Announcements
  if ($('announcementList') && data.announcements.length) {
    $('announcementList').replaceChildren(...data.announcements.map((a) => el('article', { className: 'card p-6' },
      el('h3', { className: 'font-bold text-lg', textContent: a.title }),
      el('p', { className: 'mt-2 text-gray-700', style: 'white-space:pre-line', textContent: a.body }),
      a.link_url ? el('a', { className: 'mt-3 inline-block font-semibold text-blue-800 underline', href: a.link_url, textContent: a.link_label || 'Learn more' }) : '')));
    $('announcements').hidden = false;
  }

  // ---- Events
  const eventDetails = (e) => el('div', {},
    el('p', { className: 'font-semibold', textContent: e.title + (e.cancelled ? ' (cancelled)' : '') }),
    el('p', { className: 'text-sm text-gray-600', textContent: [when(e), e.location].filter(Boolean).join(' • ') }),
    e.note ? el('p', { className: 'text-sm font-semibold text-red-600', textContent: e.note }) : '',
    e.link_url && !e.cancelled ? el('a', { className: 'text-sm font-semibold text-blue-800 underline', href: e.link_url, textContent: e.link_label || 'Details' }) : '');

  const upcoming = $('upcoming-events-list');
  if (upcoming) {
    upcoming.replaceChildren(...(data.events.length
      ? data.events.slice(0, 5).map((e) => el('li', { className: 'flex items-start gap-3' },
        el('span', { className: 'px-3 py-1 rounded bg-yellow-100 text-yellow-800 text-sm', style: 'white-space:nowrap', textContent: shortDate(e.start) }),
        eventDetails(e)))
      : [el('li', { className: 'text-gray-600', textContent: 'No upcoming events.' })]));
  }
  const bar = $('topInfoPills');
  const barEvents = data.events.filter((e) => !e.cancelled).slice(0, 3);
  if (bar && barEvents.length) {
    bar.replaceChildren(...barEvents.map((e) => el('span', { className: 'inline-flex items-center gap-2 bg-white/10 rounded-full px-3 py-1' },
      icon('fa-calendar-day'), ` ${e.title} • ${shortDate(e.start)}`)));
    $('topInfoBar').classList.remove('hidden');
  }

  // ---- Featured events and posters, posters section
  const posterCard = (image, title, text, href) => {
    const body = [
      image ? el('img', { src: image.thumb, alt: image.alt || title, loading: 'lazy', style: 'width:100%;height:320px;object-fit:contain;background:#f1f5f9' }) : '',
      el('div', { className: 'p-5' },
        el('h3', { className: 'font-bold text-lg', textContent: title }),
        text ? el('p', { className: 'text-sm text-gray-600 mt-1', textContent: text }) : ''),
    ];
    return el('article', { className: 'card overflow-hidden' }, href ? el('a', { className: 'block', href, target: href.startsWith('/#') ? '' : '_blank', rel: 'noopener' }, ...body) : el('div', {}, ...body));
  };
  if ($('featuredList')) {
    const seen = new Set();
    const cards = data.events
      .filter((e) => e.featured && !e.cancelled && !seen.has(e.id) && seen.add(e.id))
      .map((e) => posterCard(e.poster, e.title, `${longDate(e.start)} • ${when(e)}`, e.link_url || '/#events'));
    if (cards.length) { $('featuredList').replaceChildren(...cards.slice(0, 6)); $('featured').hidden = false; }
  }
  if ($('posterGrid') && data.posters.length) {
    $('posterGrid').replaceChildren(...data.posters.map((p) => posterCard(p, p.title, p.event ? `${longDate(p.event.start)} • ${when(p.event)}` : '', p.url)));
    $('posterGrid').hidden = false;
    $('posters-empty').remove();
  }

  // ---- Calendar: month, week and list
  const calendar = $('calendar');
  if (calendar) {
    const DAY = 86400000;
    // Work in plain dates (UTC midnight), so the visitor's own time zone never matters.
    const plain = (key) => new Date(`${key}T00:00:00Z`);
    const keyOf = (d) => d.toISOString().slice(0, 10);
    const today = dayKey(new Date());
    let view = window.matchMedia('(max-width: 640px)').matches ? 'list' : 'month';
    let cursor = plain(today);
    let selected = null;
    let request = 0;

    const range = () => {
      if (view === 'week') { const s = new Date(+cursor - cursor.getUTCDay() * DAY); return [s, new Date(+s + 7 * DAY)]; }
      const first = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), 1));
      const next = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
      if (view === 'list') return [first, next];
      const start = new Date(+first - first.getUTCDay() * DAY);
      return [start, new Date(+start + Math.ceil((next - start) / DAY / 7) * 7 * DAY)];
    };
    const plainFmt = (o) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o });
    const move = (step) => {
      cursor = view === 'week' ? new Date(+cursor + step * 7 * DAY) : new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + step, 1));
      selected = null; draw();
    };

    const draw = async () => {
      const [from, to] = range();
      const mine = ++request;
      let events = [];
      let failed = false;
      try {
        const r = await fetch(`/api/public/events?from=${keyOf(from)}&to=${keyOf(to)}`);
        if (!r.ok) throw new Error(r.status);
        events = (await r.json()).events;
      } catch { failed = true; }
      if (mine !== request) return;

      const byDay = {};
      events.forEach((e) => { (byDay[dayKey(e.start)] ||= []).push(e); });
      const button = (label, onclick, active, aria) => el('button', { type: 'button', onclick, ariaLabel: aria || label, ariaPressed: String(!!active),
        className: `px-3 py-1 rounded border text-sm font-semibold ${active ? 'bg-[color:var(--color-primary)] text-white' : 'bg-white text-[color:var(--color-primary)]'}`, textContent: label });
      const title = view === 'week' ? `Week of ${plainFmt({ month: 'long', day: 'numeric' }).format(from)}` : plainFmt({ month: 'long', year: 'numeric' }).format(cursor);
      const head = el('div', { className: 'flex flex-wrap items-center gap-2 mb-4' },
        button('‹', () => move(-1), false, 'Previous'), button('›', () => move(1), false, 'Next'),
        el('h3', { className: 'font-bold text-lg flex-1', ariaLive: 'polite', textContent: title }),
        ...['month', 'week', 'list'].map((v) => button(v[0].toUpperCase() + v.slice(1), () => { view = v; selected = null; draw(); }, view === v)));

      const listOf = (keys) => {
        const rows = keys.filter((k) => byDay[k]).map((k) => el('li', {},
          el('p', { className: 'text-sm font-bold text-[color:var(--color-primary)] mb-1', textContent: longDate(byDay[k][0].start) }),
          el('div', { className: 'space-y-2' }, ...byDay[k].map(eventDetails))));
        return el('ul', { className: 'space-y-4' }, ...(rows.length ? rows : [el('li', { className: 'text-gray-600', textContent: 'Nothing scheduled.' })]));
      };
      const keys = [];
      for (let d = +from; d < +to; d += DAY) keys.push(keyOf(new Date(d)));

      let body;
      if (failed) body = el('p', { className: 'text-gray-600', textContent: 'The calendar could not be loaded. Please try again shortly.' });
      else if (view !== 'month') body = listOf(keys);
      else {
        const grid = el('div', { style: 'display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px' },
          ...['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => el('div', { className: 'text-center text-xs font-semibold text-gray-500', textContent: d, ariaHidden: 'true' })),
          ...keys.map((k) => {
            const items = byDay[k] || [];
            const inMonth = plain(k).getUTCMonth() === cursor.getUTCMonth();
            const cell = el('button', { type: 'button', disabled: !items.length, ariaLabel: `${plainFmt({ month: 'long', day: 'numeric' }).format(plain(k))}, ${items.length} event${items.length === 1 ? '' : 's'}`,
              onclick: () => { selected = k; details.replaceChildren(listOf([k])); },
              style: `min-height:52px;border-radius:8px;border:1px solid ${k === today ? 'var(--color-secondary)' : '#e5e7eb'};padding:4px;text-align:left;vertical-align:top;overflow:hidden;opacity:${inMonth ? 1 : 0.4};background:${items.length ? '#fefce8' : '#fff'}` },
            el('span', { className: 'text-xs font-semibold', textContent: String(plain(k).getUTCDate()) }),
            ...items.slice(0, 2).map((e) => el('span', { style: `display:block;font-size:10px;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${e.cancelled ? 'text-decoration:line-through' : ''}`, textContent: e.title })));
            return cell;
          }));
        const details = el('div', { className: 'mt-4', ariaLive: 'polite' });
        if (selected && byDay[selected]) details.append(listOf([selected]));
        body = el('div', {}, grid, details);
      }
      calendar.replaceChildren(head, body);
    };
    draw();
  }

  // ---- Forms
  document.querySelectorAll('form[data-form]').forEach((form) => {
    const openedAt = Date.now();
    const status = form.querySelector('[data-form-status]');
    const submit = form.querySelector('[type=submit]');
    // Hidden from people, tempting to spam robots.
    form.append(el('div', { style: 'position:absolute;left:-9999px', ariaHidden: 'true' },
      el('label', {}, 'Leave this empty', el('input', { name: 'website', tabIndex: -1, autocomplete: 'off' }))));
    const date = form.querySelector('input[type=date]');
    if (date) date.min = dayKey(new Date());

    const say = (text, ok) => { status.textContent = text; status.style.color = ok ? '#15803d' : '#b91c1c'; };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!form.checkValidity()) {
        const bad = form.querySelector(':invalid:not(fieldset)');
        const label = bad.closest('label')?.firstChild?.textContent.trim() || form.querySelector(`label[for="${bad.id}"]`)?.textContent.trim() || '';
        say(bad.name === 'consent' ? 'Please tick the box so we have your permission to contact you.' : `${label ? `${label}: ` : ''}${bad.validationMessage}`, false);
        bad.focus();
        return;
      }
      const body = { elapsed: Date.now() - openedAt };
      new FormData(form).forEach((value, key) => {
        if (key === 'ministry_interests') (body[key] ||= []).push(value); else body[key] = value;
      });
      submit.disabled = true;
      say('Sending…', true);
      try {
        const r = await fetch(`/api/public/${form.dataset.form}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const result = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(result.error || 'Something went wrong on our side.');
        form.reset();
        say(result.message, true);
      } catch (error) {
        say(error instanceof TypeError ? 'We could not reach the website. Check your connection and try again.' : error.message, false);
      } finally { submit.disabled = false; }
    });
  });
})();
