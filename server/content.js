// Puts published content into the site's own HTML pages, and reads the original
// wording back out of them.
//
// Attributes used in the pages:
//   data-cms="key"        the section an element belongs to
//   data-field="x"        its text (or image source) is field x
//   data-paras="x"        its paragraphs are field x, split on blank lines
//   data-list="x"         its first child is the template for each item of list x
//   data-href="x|map"     its link comes from field x (optionally tel, mailto, map)
//   data-src="x|mapembed" likewise for an embedded frame
//   data-json             the element is a JSON script holding the whole section
//   data-hide-empty="x"   hidden while list x is empty
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as cheerio from 'cheerio';
import { sections, sectionByKey } from './content-schema.js';

export const publicDir = join(import.meta.dirname, '..', 'public');
const originals = new Map(readdirSync(publicDir).filter((f) => f.endsWith('.html')).map((f) => [`/${f}`, readFileSync(join(publicDir, f), 'utf8')]));
export const hasPage = (path) => originals.has(path);

const formats = {
  tel: (v) => { const d = v.replace(/[^\d+]/g, ''); return `tel:${d.startsWith('+') ? d : d.length === 10 ? `+1${d}` : d}`; },
  mailto: (v) => `mailto:${v}`,
  map: (v) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v)}`,
  mapembed: (v) => `https://www.google.com/maps?q=${encodeURIComponent(v)}&output=embed`,
};
const squash = (s) => s.replace(/\s+/g, ' ').trim();
const LINKS = [['data-href', 'href'], ['data-src', 'src']];

/** Elements inside `root` that belong to it and not to a list or section nested within. */
function own($, root, selector) {
  const node = root.get(0);
  return root.find(selector).add(root.filter(selector)).filter((_, e) => {
    if (e === node) return true;
    const list = $(e).parent().closest('[data-list]').get(0);
    const section = $(e).closest('[data-cms]').get(0);
    const inside = (outer) => outer && outer !== node && $.contains(node, outer);
    return !inside(list) && !inside(section);
  });
}

function fill($, root, fields, content) {
  const types = new Map(fields.map((f) => [f.key, f]));
  own($, root, '[data-field]').each((_, e) => {
    const n = $(e); const key = n.attr('data-field'); const v = content[key];
    if (!types.has(key) || v === undefined) return;
    if (types.get(key).type === 'image') {
      if (v?.url) n.attr('src', v.url).attr('alt', v.alt || ''); else n.attr('src', '/images/person.svg').attr('alt', '');
    } else {
      n.text(v ?? '');
      if (types.get(key).type === 'long') n.css('white-space', 'pre-line');
    }
  });
  own($, root, '[data-paras]').each((_, e) => {
    const n = $(e); const v = content[n.attr('data-paras')];
    if (v === undefined) return;
    const template = n.children().first().clone();
    const rest = n.children().length > 1 ? n.children().eq(1).clone() : template.clone();
    n.empty();
    v.split(/\n\s*\n/).filter(Boolean).forEach((p, i) => n.append((i ? rest : template).clone().text(squash(p))));
  });
  for (const [from, to] of LINKS) {
    own($, root, `[${from}]`).each((_, e) => {
      const [key, format] = $(e).attr(from).split('|'); const v = content[key];
      if (typeof v === 'string' && v) $(e).attr(to, format ? formats[format](v) : v);
    });
  }
  own($, root, '[data-list]').each((_, e) => {
    const n = $(e); const key = n.attr('data-list'); const items = content[key];
    if (!Array.isArray(items) || types.get(key)?.type !== 'list') return;
    const template = n.children().first().clone();
    n.empty();
    for (const item of items) { const c = template.clone(); n.append(c); fill($, c, types.get(key).fields, item); }
  });
  const hide = root.attr('data-hide-empty');
  if (hide && content[hide]) { if (content[hide].length) root.removeAttr('hidden'); else root.attr('hidden', ''); }
}

const jsonForScript = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');

/** Ministry pages expect plain image addresses, so images are flattened for them. */
function toPageJson(content) {
  const out = structuredClone(content);
  for (const l of out.leaders || []) l.photo = l.photo?.url || '/images/person.svg';
  out.gallery &&= out.gallery.filter((g) => g.photo).map((g) => ({ photo: g.photo.url, alt: g.photo.alt }));
  return out;
}

/** Builds one page. `content` maps section keys to what should be shown. */
export function renderPage(path, content, { seed, jsonLd, preview } = {}) {
  const $ = cheerio.load(originals.get(path));
  $('[data-cms]').each((_, e) => {
    const root = $(e); const key = root.attr('data-cms');
    const section = sectionByKey.get(key); const value = content[key];
    if (!section || !value) return;
    if (root.is('[data-json]')) root.text(jsonForScript(toPageJson(value)));
    else fill($, root, section.fields, value);
  });
  if (seed) $('body').append(`<script type="application/json" id="cms-data">${jsonForScript(seed)}</script>`);
  if (jsonLd) $('head').append(`<script type="application/ld+json">${jsonForScript(jsonLd)}</script>`);
  if (preview) {
    $('head').append('<meta name="robots" content="noindex">');
    $('body').append('<div style="position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999;background:#173262;color:#fff;padding:10px 18px;border-radius:999px;font:600 14px sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.3)">Preview: visitors cannot see these changes yet</div>');
  }
  return $.html();
}

// ---- Reading the original wording
function read($, root, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === 'list') {
      const n = own($, root, `[data-list="${f.key}"]`).first();
      if (n.length) out[f.key] = n.children().toArray().map((c) => read($, $(c), f.fields)).filter((i) => Object.values(i).some((v) => v && v !== '#'));
      continue;
    }
    const paras = own($, root, `[data-paras="${f.key}"]`).first();
    if (paras.length) { out[f.key] = paras.children().toArray().map((p) => squash($(p).text())).join('\n\n'); continue; }
    const n = own($, root, `[data-field="${f.key}"]`).first();
    if (f.type === 'image') { if (n.length) out[f.key] = { url: n.attr('src'), alt: n.attr('alt') || '' }; } else if (f.type === 'url') {
      const link = own($, root, `[data-href="${f.key}"]`).first();
      if (link.length) out[f.key] = link.attr('href');
    } else if (n.length) out[f.key] = squash(n.text());
  }
  return out;
}

const emptyOf = (fields) => Object.fromEntries(fields.map((f) => [f.key, f.type === 'list' ? [] : f.type === 'image' ? null : '']));

function readDefaults(section) {
  const result = emptyOf(section.fields);
  // A section can appear on more than one page; its main page wins.
  const main = section.page === '/' ? '/index.html' : section.page;
  for (const path of [main, ...originals.keys()]) {
    const $ = cheerio.load(originals.get(path));
    $(`[data-cms="${section.key}"]`).each((_, e) => {
      let found;
      if ($(e).is('[data-json]')) {
        found = JSON.parse($(e).text());
        for (const l of found.leaders || []) l.photo = { url: l.photo, alt: l.name };
        found.gallery &&= found.gallery.map((u) => ({ photo: { url: u, alt: '' } }));
        found.announcements &&= found.announcements.map((t) => ({ text: t }));
      } else found = read($, $(e), section.fields);
      for (const f of section.fields) {
        const has = Array.isArray(result[f.key]) ? result[f.key].length : result[f.key];
        if (!has && found[f.key] !== undefined) result[f.key] = found[f.key];
      }
    });
  }
  return result;
}
export const defaults = Object.fromEntries(sections.map((s) => [s.key, readDefaults(s)]));
