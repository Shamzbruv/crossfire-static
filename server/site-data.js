// Published content for the public site, cached in memory and on disk. If the
// database cannot be reached, visitors keep seeing the last published version.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DateTime } from 'luxon';
import { config } from './config.js';
import { server, must } from './supabase.js';
import { expand } from './recurrence.js';
import { hasPage, renderPage } from './content.js';

const FRESH_MS = 30_000;
const cacheFile = join(import.meta.dirname, '..', '.cache', 'site.json');
let cached = null;
let loadedAt = 0;
let loading = null;
let version = 0;
try { cached = JSON.parse(readFileSync(cacheFile, 'utf8')); } catch { /* first start */ }

const EMPTY = { settings: { timezone: 'America/New_York' }, sections: {}, announcements: [], events: [], posters: [], albums: [] };
const image = (m) => (m ? { url: m.url, thumb: m.thumb_url, alt: m.alt_text, title: m.title } : null);

async function load() {
  const [settings, sections, announcements, events, posters, albums] = await Promise.all([
    must(server.from('site_settings').select('key,value').in('key', ['timezone'])),
    must(server.from('content_sections').select('key,published').not('published', 'is', null)),
    must(server.from('announcements').select('id,title,body,link_url,link_label,is_pinned,publish_at,expires_at,created_at').eq('status', 'published')),
    must(server.from('events').select('id,title,description,category,location,starts_at,ends_at,all_day,status,publish_at,is_featured,link_url,link_label,recurrence,recur_interval,recur_until,exceptions:event_exceptions(*),media:event_media(sort_order,asset:media_assets(url,thumb_url,alt_text,title,archived_at,expires_at))').in('status', ['published', 'cancelled']).eq('is_public', true)),
    must(server.from('media_assets').select('id,title,alt_text,url,thumb_url,show_from,expires_at,links:event_media(event_id)').eq('is_featured', true).is('archived_at', null).order('created_at', { ascending: false })),
    must(server.from('gallery_albums').select('title,description,items:gallery_items(caption,sort_order,asset:media_assets(url,thumb_url,alt_text,title,archived_at))').eq('status', 'published').order('sort_order')),
  ]);
  return { settings: { ...EMPTY.settings, ...Object.fromEntries(settings.map((s) => [s.key, s.value])) },
    sections: Object.fromEntries(sections.map((s) => [s.key, s.published])), announcements, events, posters, albums };
}

export const invalidate = () => { version++; loadedAt = 0; };

async function raw() {
  if (cached && Date.now() - loadedAt < FRESH_MS) return cached;
  if (!config.configured) return cached || EMPTY;
  loading ||= (async () => {
    const started = version;
    try {
      cached = await load();
      // Something was published while we were reading: leave the copy stale.
      loadedAt = version === started ? Date.now() : 0;
      try { mkdirSync(join(cacheFile, '..'), { recursive: true }); writeFileSync(cacheFile, JSON.stringify(cached)); } catch { /* read-only disk */ }
    } catch (error) {
      console.error('Published content could not be refreshed; serving the last copy.', error.message);
      cached ||= EMPTY;
      loadedAt = Date.now() - FRESH_MS + 10_000; // try again in ten seconds
    } finally { loading = null; }
    return cached;
  })();
  return loading;
}

const live = (from, until, now) => (!from || new Date(from) <= now) && (!until || new Date(until) > now);

const publicEvent = (o, now) => {
  const e = o.event;
  const poster = (e.media || []).filter((m) => m.asset && !m.asset.archived_at && live(null, m.asset.expires_at, now)).sort((a, b) => a.sort_order - b.sort_order)[0];
  return { id: e.id, title: e.title, description: e.description, category: e.category, location: e.location, start: o.start, end: o.end, all_day: e.all_day,
    cancelled: o.cancelled, note: o.note, featured: e.is_featured, link_url: e.link_url, link_label: e.link_label, poster: image(poster?.asset) };
};

export async function publicEvents(from, to) {
  const data = await raw(); const now = new Date();
  return expand(data.events.filter((e) => live(e.publish_at, null, now)), from, to, data.settings.timezone).map((o) => publicEvent(o, now));
}

export async function publicGallery() {
  const { albums } = await raw();
  return albums.map((a) => ({ title: a.title, description: a.description,
    images: a.items.filter((i) => i.asset && !i.asset.archived_at).sort((x, y) => x.sort_order - y.sort_order)
      .map((i) => ({ url: i.asset.url, thumb: i.asset.thumb_url, alt: i.caption || i.asset.alt_text || i.asset.title })) })).filter((a) => a.images.length);
}

async function seedFor() {
  const data = await raw(); const now = new Date(); const tz = data.settings.timezone;
  const start = DateTime.now().setZone(tz);
  const events = (await publicEvents(start.toISO(), start.plus({ days: 60 }).toISO()));
  return {
    timezone: tz,
    events: events.slice(0, 60),
    announcements: data.announcements.filter((a) => live(a.publish_at, a.expires_at, now))
      .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned) || new Date(b.publish_at || b.created_at) - new Date(a.publish_at || a.created_at))
      .slice(0, 6).map(({ title, body, link_url, link_label }) => ({ title, body, link_url, link_label })),
    posters: data.posters.filter((p) => live(p.show_from, p.expires_at, now)).slice(0, 12)
      .map((p) => ({ ...image(p), event: events.find((e) => !e.cancelled && p.links.some((l) => l.event_id === e.id)) || null })),
  };
}

const eventsJsonLd = (events) => ({ '@context': 'https://schema.org', '@graph': events.slice(0, 10).map((e) => ({
  '@type': 'Event', name: e.title, startDate: e.start, ...(e.end ? { endDate: e.end } : {}), ...(e.description ? { description: e.description } : {}),
  eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode', eventStatus: `https://schema.org/Event${e.cancelled ? 'Cancelled' : 'Scheduled'}`,
  ...(e.poster ? { image: new URL(e.poster.url, 'https://www.crossfireworshipcenter.org').href } : {}),
  location: { '@type': 'Place', name: e.location || 'Crossfire Worship Center', address: '13010 8th Street, Bowie, MD 20720' } })) });

/** `drafts` (section key → content) is given only for a signed-in editor's preview. */
export async function page(path, drafts) {
  if (!hasPage(path)) return null;
  const { sections } = await raw();
  const seed = path === '/index.html' ? await seedFor() : null;
  return renderPage(path, drafts ? { ...sections, ...drafts } : sections, { seed, jsonLd: seed?.events.length ? eventsJsonLd(seed.events) : null, preview: Boolean(drafts) });
}
export const timezone = async () => (await raw()).settings.timezone;
