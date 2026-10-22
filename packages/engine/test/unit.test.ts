import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSitemapXml, typeFromSitemap } from '../src/sitemap.ts';
import { parseRobots } from '../src/audit/index.ts';
import { fingerprint } from '../src/audit/fingerprint.ts';
import { scoreAudit } from '../src/audit/score.ts';
import { hasRawShortcodes, cleanContent, detectFormProvider } from '../src/extract/clean.ts';
import { comparePage, textSimilarity, sameUrl } from '../src/verify/compare.ts';
import { approvedBy } from '../src/verify/allowlist.ts';
import { snapshotHtml } from '../src/seo.ts';
import type { BaselinePage } from '../src/baseline/index.ts';

test('sitemaps: index vs urlset, CDATA, images', () => {
  const idx = parseSitemapXml('<sitemapindex><sitemap><loc>https://a.co/page-sitemap.xml</loc></sitemap></sitemapindex>');
  assert.equal(idx.kind, 'index');
  const set = parseSitemapXml('<urlset><url><loc><![CDATA[https://a.co/x/?a=1&amp;b=2]]></loc><lastmod>2024-01-01</lastmod><image:image><image:loc>https://a.co/i.jpg</image:loc></image:image></url></urlset>');
  assert.deepEqual(set.entries[0], { loc: 'https://a.co/x/?a=1&b=2', lastmod: '2024-01-01', images: ['https://a.co/i.jpg'] });
});

test('sitemaps: content type from Yoast, Rank Math and core names', () => {
  assert.equal(typeFromSitemap('post-sitemap.xml'), 'post');
  assert.equal(typeFromSitemap('page-sitemap2.xml'), 'page');
  assert.equal(typeFromSitemap('podcast-sitemap.xml'), 'podcast');
  assert.equal(typeFromSitemap('post_tag-sitemap.xml'), 'tag');
  assert.equal(typeFromSitemap('wp-sitemap-posts-product-1.xml'), 'product');
  assert.equal(typeFromSitemap('wp-sitemap-taxonomies-category-1.xml'), 'category');
});

test('robots: detects disallow-all only under the * group', () => {
  assert.equal(parseRobots('User-agent: *\nDisallow: /\n').disallowAll, true);
  assert.equal(parseRobots('User-agent: BadBot\nDisallow: /\nUser-agent: *\nDisallow: /wp-admin/\nSitemap: https://a.co/s.xml').disallowAll, false);
  assert.deepEqual(parseRobots('Sitemap: https://a.co/s.xml').sitemaps, ['https://a.co/s.xml']);
});

test('fingerprint: builders, SEO plugin, forms, commerce', () => {
  const html = '<meta name="generator" content="WordPress 6.6"><link href="/wp-content/themes/Divi/style.css"><div class="et_pb_section"></div><form class="wpcf7-form"></form><div class="woocommerce"></div>';
  const t = fingerprint(html, {}, ['wp/v2', 'yoast/v1'], true);
  assert.equal(t.version, '6.6');
  assert.ok(t.builders.includes('Divi'));
  assert.equal(t.seoPlugin, 'Yoast SEO');
  assert.deepEqual(t.forms, ['Contact Form 7']);
  assert.deepEqual(t.commerce, ['WooCommerce']);
});

test('audit score: store → M3 waitlist, membership → refer, big blog → M2', () => {
  const base = fingerprint('<meta name="generator" content="WordPress 6.6">', {}, ['wp/v2'], true);
  assert.equal(scoreAudit({ ...base, commerce: ['WooCommerce'] }, { page: 5 }, true).milestone, 'M3');
  assert.equal(scoreAudit({ ...base, membership: ['LearnDash'] }, { page: 5 }, true).milestone, 'refer');
  const blog = scoreAudit(base, { page: 5, post: 60 }, true);
  assert.equal(blog.milestone, 'M2');
  assert.ok(blog.waitlist.includes('content-M2'));
  assert.equal(scoreAudit(base, { page: 8 }, true).milestone, 'M1');
});

test('extract: raw shortcodes and form providers', () => {
  assert.ok(hasRawShortcodes('[vc_row full_width="yes"][vc_column]'));
  assert.ok(!hasRawShortcodes('<p>Price [in GBP]</p>'));
  assert.equal(detectFormProvider('https://app.kit.com/forms/1/subscriptions', ''), 'Kit (ConvertKit)');
  assert.equal(detectFormProvider('/contact/#wpcf7-f1', 'wpcf7-form'), 'Contact Form 7');
});

test('extract: clean content strips theme markup, keeps semantics, relativises links', () => {
  const { html, markdown } = cleanContent(
    '<div class="vc_row" style="x"><div class="wpb_wrapper"><h2 class="t">Hi</h2><p>See <a class="btn" href="https://a.co/about/">about</a></p><img data-src="https://a.co/wp-content/uploads/x.jpg" src="data:image/gif;base64,R0" alt="X"><script>bad()</script></div></div>',
    'https://a.co/',
    'https://a.co',
    new Map(),
  );
  assert.ok(!/class=|style=|script/.test(html));
  assert.ok(html.includes('href="/about/"'));
  assert.ok(html.includes('src="/wp-content/uploads/x.jpg"'));
  assert.ok(markdown.startsWith('## Hi'));
});

const page = (over: Partial<BaselinePage> = {}, html = ''): BaselinePage => ({
  path: '/a/',
  url: 'https://a.co/a/',
  type: 'page',
  status: 200,
  finalPath: '/a/',
  chain: [{ url: 'https://a.co/a/', status: 200 }],
  xRobotsTag: null,
  contentType: 'text/html',
  snapshot: snapshotHtml(html, 'https://a.co/a/', 'https://a.co'),
  capturedAt: '',
  ...over,
});
const HEAD = (title: string, canonical = 'https://a.co/a/') =>
  `<html lang="en"><head><title>${title}</title><meta name="description" content="D"><link rel="canonical" href="${canonical}"><script type="application/ld+json">{"@type":"WebPage"}</script></head><body><main><h1>H</h1><p>${'word '.repeat(5)}alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon</p><a href="/b/">b</a></main></body></html>`;

test('verify: identical pages produce no diffs; staging host in canonical does', () => {
  const base = page({}, HEAD('T'));
  const cand = { status: 200, finalPath: '/a/', chain: [{ status: 200 }], xRobotsTag: null, snapshot: snapshotHtml(HEAD('T'), 'https://stg.dev/a/', ['https://stg.dev', 'https://a.co']) };
  assert.deepEqual(comparePage(base, cand, 'https://a.co', 'refresh'), []);
  const leaked = { ...cand, snapshot: snapshotHtml(HEAD('T', 'https://stg.dev/a/'), 'https://stg.dev/a/', ['https://stg.dev', 'https://a.co']) };
  assert.deepEqual(comparePage(base, leaked, 'https://a.co', 'refresh').map((d) => d.kind), ['canonical-host']);
});

test('verify: title change, missing page, redirect target', () => {
  const base = page({}, HEAD('T'));
  const changed = { status: 200, finalPath: '/a/', chain: [{ status: 200 }], xRobotsTag: null, snapshot: snapshotHtml(HEAD('New'), 'https://a.co/a/', 'https://a.co') };
  assert.ok(comparePage(base, changed, 'https://a.co', 'refresh').some((d) => d.kind === 'title'));
  assert.equal(comparePage(base, { status: 404, finalPath: '/a/', chain: [{ status: 404 }], xRobotsTag: null, snapshot: null }, 'https://a.co', 'refresh')[0].kind, 'page-missing');
  const redirect = page({ chain: [{ url: 'https://a.co/old/', status: 301 }, { url: 'https://a.co/new/', status: 200 }], finalPath: '/new/', path: '/old/' });
  const wrong = { status: 200, finalPath: '/', chain: [{ status: 301 }, { status: 200 }], xRobotsTag: null, snapshot: null };
  assert.equal(comparePage(redirect, wrong, 'https://a.co', 'refresh')[0].kind, 'redirect-target');
});

test('verify: helpers and allowlist', () => {
  assert.equal(textSimilarity('the quick brown fox', 'the quick brown fox jumps'), 1);
  assert.ok(textSimilarity('alpha beta gamma delta', 'alpha zzz') < 0.5);
  assert.ok(sameUrl('https://a.co/x/', 'https://stg.dev/x', 'https://a.co'));
  const d = { path: '/blog/p/', kind: 'title', key: 'title', old: 'A', new: 'B', severity: 'block' as const };
  assert.equal(approvedBy(d, [{ id: 'r', path: '/blog/*', kind: 'title', new: 'B', reason: 'rewritten' }])?.id, 'r');
  assert.equal(approvedBy(d, [{ id: 'r', path: '/blog/*', kind: 'title', new: 'C', reason: 'rewritten' }]), undefined);
});

import { markupOnly, detectFeatures } from '../src/audit/features.ts';
import { typeFromUrl, isMediaSitemap } from '../src/sitemap.ts';
import { readiness, plan } from '../src/audit/readiness.ts';
import type { HostInfo } from '../src/audit/host.ts';

test('audit: features match markup, not prose', () => {
  const prose = '<article><p>We compared WooCommerce, bbPress and Elementor for clients.</p></article>';
  assert.deepEqual(detectFeatures([{ path: '/', html: prose }], [], []).map((f) => f.id), []);
  const store = '<div class="woocommerce"><a class="add_to_cart">Buy</a></div><form class="wpcf7-form"></form>';
  const ids = detectFeatures([{ path: '/', html: store }], [], []).map((f) => f.id);
  assert.ok(ids.includes('woocommerce') && ids.includes('cf7'));
  assert.ok(markupOnly('<script>gtag("G-ABC1234567")</script><p>hello</p>').includes('G-ABC1234567'));
});

test('audit: type from URL for generic sitemaps; media sitemaps skipped', () => {
  assert.equal(typeFromUrl('/2024/05/hello-world/'), 'post');
  assert.equal(typeFromUrl('/news/2024/05/hello/'), 'post');
  assert.equal(typeFromUrl('/about/'), 'page');
  assert.ok(isMediaSitemap('news/image-sitemap-1.xml'));
  assert.equal(typeFromSitemap('sitemap-1.xml'), 'generic');
});

test('audit: readiness follows what was found', () => {
  const host = { onCloudflare: false, dnsProvider: 'GoDaddy', nameservers: ['ns1.domaincontrol.com'] } as HostInfo;
  const features = detectFeatures([{ path: '/contact/', html: '<form class="wpcf7-form"></form><div class="pum-overlay"></div>' }], [], []);
  const items = readiness(features, host, true, { page: 5 }, []);
  const ids = items.map((i) => i.id);
  for (const id of ['github', 'cloudflare', 'dns', 'form-destination', 'email-service', 'turnstile', 'popup-rules']) assert.ok(ids.includes(id), id);
  assert.equal(items.find((i) => i.id === 'cloudflare')!.status, 'needed');
  assert.equal(items.find((i) => i.id === 'popup-rules')!.status, 'decide');
  const steps = plan(features, items, 'classic theme', 'M1');
  assert.ok(steps.find((s) => s.skill === '/atria:features')!.applies);
  assert.deepEqual(steps.map((s) => s.n), steps.map((_, i) => i + 1));
});

import { outline, playbookFor } from '../src/extract/layout.ts';
import { readWxr, wxrSummary, elementorWidgets } from '../src/extract/wxr.ts';

test('extract: playbook choice per page', () => {
  assert.equal(playbookFor(['Elementor', 'Block editor (Gutenberg)'], 'classic'), 'elementor');
  assert.equal(playbookFor(['WPBakery'], 'classic'), 'wpbakery');
  assert.equal(playbookFor([], 'block'), 'blocks');
  assert.equal(playbookFor([], 'classic'), 'classic');
});

test('extract: layout outlines per builder', () => {
  const el = outline('<div class="elementor-section"><h1>Hi</h1><div class="elementor-column"></div><div class="elementor-column"></div><div data-widget_type="heading.default"></div><div data-widget_type="button.default"></div></div><div class="elementor-section"><form></form></div>', 'elementor');
  assert.equal(el.length, 2);
  assert.equal(el[0].role, 'hero');
  assert.equal(el[0].columns, 2);
  assert.deepEqual(el[0].widgets.map((w) => w.type).sort(), ['button', 'heading']);
  assert.equal(el[1].role, 'form');
  const wpb = outline('<div class="vc_row"><div class="wpb_column"><div class="wpb_wrapper"><div class="wpb_text_column">Text</div></div></div></div><div class="vc_row desktop-hidden"><p>mobile copy</p></div>', 'wpbakery');
  assert.equal(wpb.length, 1);
  assert.deepEqual(wpb[0].widgets.map((w) => w.type), ['wpb_text_column']);
  const blocks = outline('<div class="wp-block-cover"><h1>Big</h1></div><div class="wp-block-columns"><div class="wp-block-column">a</div><div class="wp-block-column">b</div></div>', 'blocks');
  assert.deepEqual(blocks.map((b) => [b.role, b.columns]), [['hero', 1], ['columns', 2]]);
  const classic = outline('<p>Intro</p><h2>One</h2><p>a</p><h2>Two</h2><ul><li>x</li></ul>', 'classic');
  assert.equal(classic.length, 3);
});

test('extract: WXR export — drafts, Elementor data, SEO fields', async () => {
  const w = await readWxr(new URL('./fixtures/export.xml', import.meta.url).pathname);
  assert.equal(w.site.title, 'Acme Studio');
  assert.equal(w.items.length, 2);
  const s = wxrSummary(w);
  assert.deepEqual(s.byTypeStatus.page, { publish: 1, draft: 1 });
  assert.equal(s.elementor, 1);
  assert.equal(s.shortcodes, 1);
  assert.equal(s.seoMeta, 1);
  assert.deepEqual(elementorWidgets(w.items[0].meta._elementor_data), { heading: 2, form: 1 });
  assert.deepEqual(w.items[1].terms, { category: ['News'] });
});

import { mkdtemp, mkdir as mkdirp, writeFile as wf } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as pjoin } from 'node:path';
import { parseCsv, parseRedirectCsv, parseSearchConsoleCsv, buildSeoPlan } from '../src/seo/plan.ts';
import { rulesFor } from '../src/seo/decisions.ts';
import { workspaceFor } from '../src/workspace.ts';

test('seo: CSV readers for redirect plugins and Search Console', () => {
  assert.deepEqual(parseCsv('a,"b,c",d\n"x ""q""",y,z\n'), [['a', 'b,c', 'd'], ['x "q"', 'y', 'z']]);
  const r = parseRedirectCsv('source,target,regex,code\n/old/,/new/,0,301\n/re.*,/x/,1,301\nhttps://a.co/p/,https://other.com/,0,302\n', 'https://a.co');
  assert.deepEqual(r, [
    { from: '/old/', to: '/new/', status: 301, source: 'plugin' },
    { from: '/p/', to: 'https://other.com/', status: 302, source: 'plugin' },
  ]);
  const g = parseSearchConsoleCsv('Top pages,Clicks,Impressions\nhttps://a.co/x/,"1,204",9\nhttps://b.co/y/,5,1\n', 'https://a.co');
  assert.deepEqual(g, [{ path: '/x/', clicks: 1204 }]);
});

test('seo: plan finds issues; fixes become allowlist rules', async () => {
  const home = await mkdtemp(pjoin(tmpdir(), 'atria-seo-'));
  const ws = workspaceFor('https://a.co', home);
  await mkdirp(pjoin(ws.baselineDir, 'pages'), { recursive: true });
  const snap = (title: string, extra: Partial<Record<string, unknown>> = {}) => ({ title, description: null, robots: null, canonical: null, og: {}, twitter: {}, hreflang: [], jsonLd: [], schemaTypes: [], h1: ['A', 'B'], headings: [], links: [], navLinks: ['/gone/'], images: [], text: '', words: 0, forms: 0, lang: 'en', ...extra });
  const page = (path: string, status: number, chain: { url: string; status: number }[], s: unknown) => ({ path, url: 'https://a.co' + path, type: 'page', status, finalPath: path, chain, xRobotsTag: null, contentType: 'text/html', snapshot: s, capturedAt: '' });
  await wf(pjoin(ws.baselineDir, 'pages', 'a.json'), JSON.stringify(page('/a/', 200, [{ url: 'https://a.co/a/', status: 200 }], snap('Same'))));
  await wf(pjoin(ws.baselineDir, 'pages', 'b.json'), JSON.stringify(page('/b/', 200, [{ url: 'https://a.co/b/', status: 200 }], snap('Same'))));
  await wf(pjoin(ws.baselineDir, 'pages', 'old.json'), JSON.stringify({ ...page('/old/', 200, [{ url: 'https://a.co/old/', status: 301 }, { url: 'https://a.co/a/', status: 200 }], null), finalPath: '/a/' }));
  await wf(pjoin(ws.baselineDir, 'pages', 'gone.json'), JSON.stringify(page('/gone/', 404, [{ url: 'https://a.co/gone/', status: 404 }], null)));
  await wf(pjoin(ws.baselineDir, 'site.json'), JSON.stringify({ origin: 'https://a.co', capturedAt: '2026-10-21T00:00:00Z', robotsTxt: 'User-agent: *\nDisallow:\nSitemap: https://a.co/sitemap_index.xml', sitemaps: { 'page-sitemap.xml': [{ loc: '/a/' }] }, feeds: {}, notFound: { path: '/x/', status: 200, finalPath: '/' }, uploads: [], screenshotPaths: [], widths: [] }));
  const audit = { origin: 'https://a.co', host: { httpsRedirect: true, wwwBehaviour: 'ok', trailingSlash: 'redirects-to-slash' } } as never;
  const plan = await buildSeoPlan(audit, ws, { scoped: false });
  const ids = plan.issues.map((i) => i.id);
  for (const id of ['duplicate-titles', 'missing-description', 'missing-canonical', 'multiple-h1', 'broken-links', 'soft-404']) assert.ok(ids.includes(id), id);
  assert.deepEqual(plan.redirects, [{ from: '/old/', to: '/a/', status: 301, source: 'site' }]);
  assert.equal(plan.sitemapIndex, 'sitemap_index.xml');
  assert.deepEqual(plan.urls.map((u) => u.action), ['keep', 'keep', 'gone', 'redirect']);
  const rules = rulesFor(plan, { decidedAt: '', issues: { 'duplicate-titles': { choice: 'fix', reason: 'Distinct titles' }, 'multiple-h1': { choice: 'preserve' } } });
  assert.deepEqual(rules, [{ id: 'seo-fix-duplicate-titles', path: ['/a/', '/b/'], kind: ['title', 'og'], reason: 'Distinct titles' }]);
});

import { componentKey, deriveTokens, tokensCss, planComponents } from '../src/look/plan.ts';

test('look: sections group into components; tokens per mode', () => {
  assert.equal(componentKey({ role: 'columns', columns: 3, images: 2, buttons: 0, background: true }), 'columns|3|img|bg');
  assert.equal(componentKey({ role: 'hero', columns: 2, images: 1, buttons: 1, background: false }), 'hero||img|');
  const sec = (role: string, columns: number, images = 0) => ({ index: 0, role, heading: null, columns, widgets: [], images, buttons: 0, words: 10, background: false, html: '<p>x</p>', cols: [], bgImage: null, spans: [] });
  const entries = [
    { path: '/a/', layout: [sec('hero', 1), sec('columns', 3, 3)] },
    { path: '/b/', layout: [sec('hero', 1), sec('columns', 3, 3), sec('cta', 1)] },
  ] as never;
  const comps = planComponents(entries, []);
  assert.deepEqual(comps.map((c) => [c.name, c.uses]), [['Hero', 2], ['Columns3ColMedia', 2], ['CallToAction', 1]]);
  const design = {
    type: { body: { family: 'Lato', size: 16, weight: 400, lineHeight: 1.6, letterSpacing: 0, color: 'rgb(20, 20, 20)', transform: 'none' }, h1: { family: 'Lora', size: 52, weight: 700, lineHeight: 1.1, letterSpacing: -0.01, color: '', transform: 'none' }, h2: { family: 'Lora', size: 34, weight: 700, lineHeight: 1.2, letterSpacing: 0, color: '', transform: 'none' }, h3: null, small: null },
    colors: { text: 'rgb(20, 20, 20)', background: 'rgb(255, 255, 255)', link: 'rgb(200, 30, 60)', palette: [] },
    buttons: [{ bg: 'rgb(200, 30, 60)', color: 'rgb(255, 255, 255)', radius: '4px', padding: '12px 24px', font: 'Lato', size: 16, weight: 600, border: '' }],
    layout: { containerMax: 1140, sectionPaddingY: [120], gridGaps: [30], radius: ['8px'] },
  } as never;
  const f = deriveTokens(design, 'faithful', []);
  assert.equal(f.fontHeading, 'Lora');
  assert.equal(f.colors.primary, '#c81e3c');
  assert.equal(f.radius.button, '4px');
  assert.equal(f.container, 1140);
  const r = deriveTokens(design, 'refresh', []);
  assert.equal(r.colors.primary, '#c81e3c'); // same brand
  assert.equal(r.radius.button, '999px'); // cleaner system
  assert.ok(tokensCss(r).includes('--atria-primary: #c81e3c'));
});

test('audit: markupOnly keeps inline scripts (tracking IDs live there)', () => {
  const html = '<p>We use WooCommerce</p><script>gtag("config", "G-ABC1234567")</script><p>bye</p>';
  const m = markupOnly(html);
  assert.ok(m.includes('G-ABC1234567'));
  assert.ok(!m.includes('WooCommerce'));
  assert.deepEqual(fingerprint(html, {}, [], true).analytics, ['GA4 G-ABC1234567']);
});

import { extractPopups, mergePopups } from '../src/extract/popups.ts';
import { parseTags } from '../src/features/plan.ts';

test('features: popups by provider with triggers and frequency', () => {
  const kit = `<form class="seva-form formkit-form" action="https://app.kit.com/forms/1/subscriptions" data-sv-form="1" data-uid="abc" data-format="modal" data-options='{"settings":{"modal":{"trigger":"timer","timer":"4","show_once_every":"-1","devices":"all"}}}'><h2>Join</h2></form><script data-uid="abc" src="https://x.ck.page/abc/index.js"></script>`;
  const [k] = extractPopups(kit, '/');
  assert.equal(k.provider, 'Kit');
  assert.deepEqual(k.triggers, [{ type: 'delay', seconds: 4 }]);
  assert.equal(k.showEveryDays, 0);
  assert.equal(k.embedScript, 'https://x.ck.page/abc/index.js');
  const pum = `<div class="pum pum-overlay" data-popmake='{"id":7,"triggers":[{"type":"exit_intent"},{"type":"auto_open","settings":{"delay":5000}}],"cookies":[{"settings":{"expires":"30 days"}}]}'><div class="pum-title">Wait!</div><div class="pum-content">Get 10% off</div></div>`;
  const [p] = extractPopups(pum, '/a/');
  assert.deepEqual(p.triggers, [{ type: 'exit-intent' }, { type: 'delay', seconds: 5 }]);
  assert.equal(p.showEveryDays, 30);
  const el = `<div data-elementor-type="popup" data-elementor-id="9" data-elementor-settings='{"triggers":{"scrolling":"yes","scrolling_offset":60}}'><h2>Hi</h2></div>`;
  assert.deepEqual(extractPopups(el, '/')[0].triggers, [{ type: 'scroll', percent: 60 }]);
  assert.deepEqual(mergePopups([[k], [{ ...k, foundOn: ['/b/'] }]])[0].foundOn, ['/', '/b/']);
});

test('features: tracking tags parsed from the audit', () => {
  assert.deepEqual(parseTags(['GA4 G-ABC1234567', 'Cloudflare Web Analytics', 'Meta Pixel']).map((t) => [t.kind, t.id, t.setsCookies]), [
    ['ga4', 'G-ABC1234567', true],
    ['cloudflare', null, false],
    ['meta', null, true],
  ]);
});

test('allowlist never approves differences that hide or mislead search engines', () => {
  const rules = [{ id: 'all', reason: 'too broad' }];
  for (const kind of ['robots-txt', 'canonical-host', 'soft-404', 'staging-indexable'])
    assert.equal(approvedBy({ path: '/', kind, key: 'x', old: 1, new: 2, severity: 'block' }, rules), undefined);
  assert.equal(approvedBy({ path: '/', kind: 'title', key: 'title', old: 'a', new: 'b', severity: 'block' }, rules)?.id, 'all');
});
