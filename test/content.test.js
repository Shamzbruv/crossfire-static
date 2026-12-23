import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { defaults, renderPage } from '../server/content.js';
import { sections, sectionByKey, validateContent } from '../server/content-schema.js';

test('every section can be read from the pages, and its own wording is valid', () => {
  for (const s of sections) {
    if (!['published_resources', 'bible_quiz'].includes(s.key)) assert.ok(Object.values(defaults[s.key]).some((v) => v?.length || v?.url), s.key);
    validateContent(s, defaults[s.key]);
  }
});
test('publishing the original wording leaves the page text unchanged', () => {
  const words = (html) => { const $ = cheerio.load(html); $('script,style').remove(); return $('body').text().replace(/\s+/g, ''); };
  for (const path of ['/index.html', '/contact.html', '/declaration_of_faith.html', '/get_to_know_us.html', '/donate.integrated.html', '/join.html']) {
    const page = path === '/index.html' ? '/' : path;
    const own = Object.fromEntries(sections.filter((s) => s.page === page).map((s) => [s.key, defaults[s.key]]));
    assert.equal(words(renderPage(path, own)), words(renderPage(path, {})), path);
  }
});
test('content typed by staff cannot become code', () => {
  const evil = '</script><script>alert(1)</script><img src=x onerror=alert(1)>';
  const html = renderPage('/index.html', { home_hero: { heading: evil, text: evil, image: { url: '/a"onerror="x', alt: evil } } });
  const men = renderPage('/men_ministry.html', { men_ministry: { ...defaults.men_ministry, title: evil } });
  assert.equal(cheerio.load(html)('[onerror*="alert"], img[src="x"]').length, 0);
  assert.ok(!cheerio.load(html)('script').toArray().some((s) => cheerio.load(html)(s).text() === 'alert(1)'));
  assert.ok(!men.includes('<script>alert(1)'));
  assert.equal(JSON.parse(cheerio.load(men)('#ministry-data').text()).title, evil);
});
test('unsafe links and missing details are refused with a clear message', () => {
  const giving = { ...defaults.giving, givelify_url: 'javascript:alert(1)' };
  assert.throws(() => validateContent(sectionByKey.get('giving'), giving), /Givelify link must be a full web address/);
  assert.throws(() => validateContent(sectionByKey.get('testimonials'), { items: [{ quote: '' }] }), /Story 1: Quote is needed/);
});
test('giving links reach both the homepage and the giving page', () => {
  const g = { ...defaults.giving, givelify_url: 'https://giving.example/new' };
  for (const p of ['/index.html', '/donate.integrated.html']) assert.ok(renderPage(p, { giving: g }).includes('https://giving.example/new'), p);
});
