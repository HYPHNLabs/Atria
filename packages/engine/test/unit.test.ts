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
