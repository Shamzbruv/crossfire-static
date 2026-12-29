import { join } from 'node:path';
import express from 'express';
import { config } from './config.js';
import { authRoutes, currentStaff, sameSiteOnly } from './auth.js';
import { adminRoutes } from './admin-routes.js';
import { publicRoutes, resendWebhook } from './public-routes.js';
import { hasPage, publicDir } from './content.js';
import { page } from './site-data.js';
import { must } from './supabase.js';
import { startWorker } from './worker.js';

const root = join(import.meta.dirname, '..');
export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' });
  if (config.production) res.set('Strict-Transport-Security', 'max-age=31536000');
  // Only the church's own domain should appear in search results.
  if (!config.canonicalHosts.includes(req.hostname)) res.set('X-Robots-Tag', 'noindex');
  // One official address. Temporary, so it can be changed without browsers remembering it.
  if (req.hostname === 'crossfireworshipcenter.org' && ['GET', 'HEAD'].includes(req.method)) return res.redirect(307, `https://www.crossfireworshipcenter.org${req.originalUrl}`);
  next();
});
app.get('/health', (_req, res) => res.json({ ok: true, database: config.configured }));

// ---- API
app.post('/api/webhooks/resend', ...resendWebhook);
app.use('/api', express.json({ limit: '1mb' }));
app.use('/api/public', publicRoutes);
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use('/api/auth', sameSiteOnly, authRoutes);
app.use('/api/admin', sameSiteOnly, adminRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// ---- Admin portal
const adminHeaders = (_req, res, next) => {
  res.set({ 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-cache', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob: ${new URL(config.supabaseUrl).origin}; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'` });
  next();
};
app.get('/admin/vendor/htm-preact.js', adminHeaders, (_req, res) => res.sendFile(join(root, 'node_modules/htm/preact/standalone.module.js')));
app.use('/admin', adminHeaders, express.static(join(root, 'admin'), { redirect: false }), (req, res, next) => (req.path === '/' ? res.sendFile(join(root, 'admin', 'index.html')) : next()));

// ---- Addresses from the old WordPress site
const moved = {
  // WordPress.com turns /admin on the bare domain into /wp-admin/ before forwarding it here.
  '/wp-admin': '/admin',
  '/about': '/get_to_know_us.html', '/about-2': '/get_to_know_us.html', '/about.html': '/get_to_know_us.html', '/donate': '/donate.integrated.html', '/support': '/donate.integrated.html',
  '/contact': '/contact.html', '/contact-us': '/contact.html', '/gallery': '/gallery.html', '/gallery-2': '/gallery.html', '/declaration-of-faith': '/declaration_of_faith.html',
  '/ministries': '/men_ministry.html', '/mens-ministry': '/men_ministry.html', '/womens-ministry': '/women_ministry.html', '/youth-ministry-2': '/youth_ministry.html', '/youth-ministry': '/youth_ministry.html', '/praise-and-worship': '/praise_and_worship.html',
  '/welcome': '/', '/index.html': '/', '/join': '/join.html', '/privacy': '/privacy.html',
  '/wp-content/uploads/2023/04/church-of-god-logo-58x63.png': '/images/logo.png', '/wp-content/uploads/2023/04/img_5574.jpeg': '/images/church-sanctuary.webp', '/wp-content/uploads/2023/04/ad0a1241-2.jpg': '/images/pastors-taylor.webp',
};
app.get('/robots.txt', (_req, res) => res.type('text').send('User-agent: *\nDisallow: /admin\nDisallow: /api\nSitemap: https://www.crossfireworshipcenter.org/sitemap.xml\n'));
app.get('/sitemap.xml', (_req, res) => res.type('xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'get_to_know_us.html', 'declaration_of_faith.html', 'men_ministry.html', 'women_ministry.html', 'youth_ministry.html', 'praise_and_worship.html', 'gallery.html', 'contact.html', 'join.html', 'donate.integrated.html', 'bible_quest_expanded_v2.html', 'privacy.html'].map((p) => `<url><loc>https://www.crossfireworshipcenter.org/${p}</loc></url>`).join('')}</urlset>`));

app.get(/^\/.*$/, async (req, res, next) => {
  const path = req.path.length > 1 ? req.path.replace(/\/+$/, '') || '/' : '/';
  // The unfinished members area was removed. Its addresses lead home.
  const target = moved[path.toLowerCase()] || (/^\/members([/_.].*)?$/i.test(path) ? '/' : undefined);
  if (target) return res.redirect(301, target + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
  const file = path === '/' ? '/index.html' : path;
  if (!hasPage(file)) return next();
  let drafts;
  if (req.query.preview !== undefined) {
    const staff = await currentStaff(req, res);
    if (!staff?.can('content')) return res.redirect('/admin');
    drafts = Object.fromEntries((await must(staff.db.from('content_sections').select('key,draft').not('draft', 'is', null))).map((s) => [s.key, s.draft]));
  }
  res.set('Cache-Control', drafts ? 'no-store' : 'public, max-age=0, must-revalidate').type('html').send(await page(file, drafts));
});
app.use(express.static(publicDir, { index: false, maxAge: '1d' }));
app.use(async (_req, res) => res.status(404).type('html').send(await page('/404.html')));

// ---- Errors people can act on; details stay in the server log.
app.use((error, req, res, _next) => {
  let { status } = error; let { message } = error;
  if (error.supabase) {
    const known = { 42501: [403, error.message.startsWith('new row') || error.message.startsWith('permission') ? 'Your role does not include this.' : error.message], 23505: [409, 'That already exists.'], 23514: [400, 'Some of those details are not valid.'], '22P02': [400, 'Some of those details are not valid.'], 23503: [409, 'That is still in use, or no longer exists.'], P0002: [404, error.message], PGRST116: [404, 'That record was not found.'] }[error.code];
    [status, message] = known || [503, 'The database is not answering. Please try again shortly.'];
  } else if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') { status = 400; message = 'That request could not be read.'; } else if (error.code === 'LIMIT_FILE_SIZE') { status = 413; message = 'That image is larger than 15 MB.'; }
  if (!status || status >= 500) console.error(`${req.method} ${req.path}`, error.code || '', error.message);
  if (res.headersSent) return res.end();
  status = status >= 400 && status < 600 ? status : 500;
  const body = status === 500 ? 'Something went wrong on our side. Please try again.' : message;
  if (req.path.startsWith('/api') || req.originalUrl.startsWith('/api')) res.status(status).json({ error: body });
  else res.status(status).type('text').send(body);
});

if (process.argv[1] === import.meta.filename) {
  const listener = app.listen(config.port, '0.0.0.0', () => console.log(`Crossfire is running on port ${config.port}`));
  startWorker();
  process.on('SIGTERM', () => { listener.close(() => process.exit(0)); setTimeout(() => process.exit(0), 8000).unref(); });
}
