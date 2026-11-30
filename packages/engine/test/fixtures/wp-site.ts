// A small fictional WordPress brochure site served locally, so every Atria
// step can run end to end without touching a real site. It mimics what the
// engine reads from WordPress: generator meta and theme assets, the REST API
// (pages, posts, media, terms, users), core sitemaps, robots.txt, a feed,
// a Contact Form 7 form, GA4, and real 404s.
//
//   node test/fixtures/wp-site.ts [port]    serve it for manual CLI runs
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

type Item = { id: number; type: 'page' | 'post'; slug: string; path: string; title: string; body: string; date: string; categories?: number[] };

const ITEMS: Item[] = [
  { id: 2, type: 'page', slug: 'home', path: '/', title: 'Fern & Field Gardens', date: '2024-01-10T09:00:00', body: '<h2>Gardens that grow with you</h2><p>We design, plant and look after small gardens across the county. Every plan starts with a walk round your plot and a cup of tea.</p><p><img src="/wp-content/uploads/2024/03/garden.png" alt="A planted border in late spring" width="1" height="1"></p><p><a class="wp-block-button__link" href="/contact/">Book a visit</a></p>' },
  { id: 5, type: 'page', slug: 'about', path: '/about/', title: 'About us', date: '2024-01-11T09:00:00', body: '<h2>Two gardeners, one van</h2><p>Fern & Field started in 2015 with a single allotment. Today we look after more than sixty gardens, from courtyards to cottage plots.</p><p>We plant for wildlife first and use peat-free compost on every job.</p>' },
  { id: 7, type: 'page', slug: 'services', path: '/services/', title: 'Services', date: '2024-01-12T09:00:00', body: '<h2>What we do</h2><ul><li>Garden design and planting plans</li><li>Seasonal maintenance visits</li><li>Hedge and tree care</li></ul><p>Prices start at £45 for a two-hour maintenance visit.</p>' },
  { id: 9, type: 'page', slug: 'contact', path: '/contact/', title: 'Contact', date: '2024-01-13T09:00:00', body: '<p>Tell us about your garden and we will reply within two working days.</p>[contact-form-7 id="12" title="Contact"]' },
  { id: 11, type: 'page', slug: 'private', path: '/private/', title: 'Client area', date: '2024-01-14T09:00:00', body: '<p>Client notes. This page is disallowed in robots.txt.</p>' },
  { id: 21, type: 'post', slug: 'spring-planting', path: '/spring-planting/', title: 'What to plant in spring', date: '2024-03-02T08:00:00', categories: [3], body: '<p>Spring is the moment for hardy perennials, early salad crops and summer bulbs.</p><h2>Perennials</h2><p>Geraniums, salvias and catmint establish quickly and feed pollinators all summer.</p>' },
  { id: 22, type: 'post', slug: 'autumn-jobs', path: '/autumn-jobs/', title: 'Five autumn jobs', date: '2023-10-05T08:00:00', categories: [3], body: '<p>Autumn is for mulching, dividing perennials and planting bulbs for next year.</p><h2>Mulch</h2><p>A five-centimetre layer of compost protects roots over winter.</p>' },
];

const CF7 = `<div class="wpcf7 no-js" id="wpcf7-f12-p9-o1"><form action="/contact/#wpcf7-f12-p9-o1" method="post" class="wpcf7-form init" novalidate="novalidate">
<input type="hidden" name="_wpcf7" value="12"><input type="hidden" name="_wpcf7_unit_tag" value="wpcf7-f12-p9-o1">
<p><label>Your name<br><input type="text" name="your-name" class="wpcf7-form-control wpcf7-text wpcf7-validates-as-required" aria-required="true"></label></p>
<p><label>Your email<br><input type="email" name="your-email" class="wpcf7-form-control wpcf7-email wpcf7-validates-as-required" aria-required="true"></label></p>
<p><label>Your message<br><textarea name="your-message" class="wpcf7-form-control wpcf7-textarea"></textarea></label></p>
<p><input type="submit" value="Send" class="wpcf7-form-control wpcf7-submit"></p></form></div>`;

// 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function page(origin: string, item: Item): string {
  const body = item.body.replace(/\[contact-form-7[^\]]*\]/, CF7);
  const url = origin + item.path;
  const desc = item.body.replace(/<[^>]+>/g, ' ').replace(/\[[^\]]+\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 150);
  const article = item.type === 'post';
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<title>${item.path === '/' ? 'Fern & Field Gardens — garden design and care' : `${item.title} — Fern & Field Gardens`}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="${article ? 'article' : 'website'}">
<meta property="og:title" content="${item.title}">
<meta property="og:url" content="${url}">
<meta property="og:site_name" content="Fern &amp; Field Gardens">
${article ? `<meta property="article:published_time" content="${item.date}+00:00">` : ''}
<meta name="generator" content="WordPress 6.6.2">
<link rel="stylesheet" id="fernfield-style-css" href="/wp-content/themes/fernfield/style.css?ver=1.2" media="all">
<link rel="stylesheet" id="contact-form-7-css" href="/wp-content/plugins/contact-form-7/includes/css/styles.css?ver=5.9" media="all">
<link rel="icon" href="/wp-content/uploads/2024/03/garden.png">
<link rel="alternate" type="application/rss+xml" title="Fern &amp; Field Gardens &raquo; Feed" href="${origin}/feed/">
<link rel="https://api.w.org/" href="${origin}/wp-json/">
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': article ? 'BlogPosting' : 'WebPage', name: item.title, url })}</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=G-FERN1234"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-FERN1234');</script>
<style>:root{--brand:#2f6b3a;--accent:#d98f2b}body{font-family:Georgia,serif;color:#1d2a1f}h1,h2{font-family:"Work Sans",sans-serif;color:#2f6b3a}.button,.wp-block-button__link{background:#2f6b3a;color:#fff;padding:12px 24px;border-radius:4px}</style>
</head>
<body class="${article ? 'post-template-default single single-post' : 'page-template-default page'} wp-theme-fernfield">
<header class="site-header"><a class="custom-logo-link" href="${origin}/"><img class="custom-logo" src="/wp-content/uploads/2024/03/garden.png" alt="Fern &amp; Field Gardens"></a>
<nav class="main-navigation"><ul id="primary-menu" class="menu">
<li class="menu-item"><a href="${origin}/">Home</a></li>
<li class="menu-item"><a href="${origin}/about/">About</a></li>
<li class="menu-item"><a href="${origin}/services/">Services</a></li>
<li class="menu-item"><a href="${origin}/contact/">Contact</a></li>
</ul></nav></header>
<main id="main" class="site-main"><article id="post-${item.id}" class="${item.type} type-${item.type} status-publish hentry">
<header class="entry-header"><h1 class="entry-title">${item.title}</h1></header>
<div class="entry-content">${body}</div>
</article></main>
<footer class="site-footer"><p>© Fern &amp; Field Gardens · <a href="${origin}/about/">About</a> · <a href="${origin}/contact/">Contact</a></p></footer>
</body></html>`;
}

const notFound = (origin: string) =>
  `<!doctype html><html lang="en-GB"><head><title>Page not found — Fern & Field Gardens</title><meta name="generator" content="WordPress 6.6.2"></head><body class="error404"><main><h1>Page not found</h1><p><a href="${origin}/">Home</a></p></main></body></html>`;

const rest = (origin: string, i: Item) => ({
  id: i.id,
  slug: i.slug,
  link: origin + i.path,
  date: i.date,
  modified: i.date,
  author: 1,
  parent: 0,
  menu_order: 0,
  template: '',
  featured_media: i.id === 21 ? 31 : 0,
  categories: i.categories ?? [],
  tags: [],
  title: { rendered: i.title.replace('&', '&#038;') },
  excerpt: { rendered: '' },
  content: { rendered: i.body.replace(/\[contact-form-7[^\]]*\]/, CF7) },
});

export type FixtureSite = { origin: string; requests: string[]; close: () => Promise<void> };

/** Starts the fixture site on 127.0.0.1 (random port unless given). */
export async function startFixtureSite(port = 0, opts: { robots?: string } = {}): Promise<FixtureSite> {
  const requests: string[] = [];
  let origin = '';
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', origin);
    const path = url.pathname;
    requests.push(path + url.search);
    const send = (status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': type, ...headers });
      res.end(body);
    };
    const json = (data: unknown, headers: Record<string, string> = {}) => send(200, 'application/json; charset=UTF-8', JSON.stringify(data), headers);
    const xml = (body: string) => send(200, 'application/xml; charset=UTF-8', `<?xml version="1.0" encoding="UTF-8"?>\n${body}`);

    if (path === '/robots.txt')
      return send(200, 'text/plain', opts.robots ?? `User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\nDisallow: /private/\n\nSitemap: ${origin}/wp-sitemap.xml\n`);
    if (path === '/wp-sitemap.xml')
      return xml(`<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${origin}/wp-sitemap-posts-page-1.xml</loc></sitemap><sitemap><loc>${origin}/wp-sitemap-posts-post-1.xml</loc></sitemap></sitemapindex>`);
    const sm = path.match(/^\/wp-sitemap-posts-(page|post)-1\.xml$/);
    if (sm)
      return xml(`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${ITEMS.filter((i) => i.type === sm[1]).map((i) => `<url><loc>${origin}${i.path}</loc><lastmod>${i.date}+00:00</lastmod></url>`).join('')}</urlset>`);
    if (path === '/feed') return send(301, 'text/html', '', { location: `${origin}/feed/` });
    if (path === '/feed/')
      return send(200, 'application/rss+xml; charset=UTF-8', `<?xml version="1.0"?><rss version="2.0"><channel><title>Fern &amp; Field Gardens</title><link>${origin}</link>${ITEMS.filter((i) => i.type === 'post').map((i) => `<item><title>${i.title}</title><link>${origin}${i.path}</link></item>`).join('')}</channel></rss>`);
    if (path === '/comments/feed/') return send(200, 'application/rss+xml; charset=UTF-8', '<?xml version="1.0"?><rss version="2.0"><channel><title>Comments</title></channel></rss>');
    if (path.startsWith('/wp-content/uploads/') && path.endsWith('.png')) return send(200, 'image/png', PNG);
    if (path.startsWith('/wp-content/')) return send(200, 'text/css', 'body{}');

    // ---- REST API ----
    if (path === '/wp-json/' || path === '/wp-json')
      return json({ name: 'Fern &amp; Field Gardens', description: 'Garden design and care', url: origin, namespaces: ['oembed/1.0', 'contact-form-7/v1', 'wp/v2', 'wp-site-health/v1'] });
    if (path === '/wp-json/wp/v2/types')
      return json({ post: { slug: 'post', rest_base: 'posts' }, page: { slug: 'page', rest_base: 'pages' }, attachment: { slug: 'attachment', rest_base: 'media' }, wp_block: { slug: 'wp_block', rest_base: 'blocks' } });
    const list = path.match(/^\/wp-json\/wp\/v2\/(pages|posts)$/);
    if (list) {
      const slug = url.searchParams.get('slug');
      const items = ITEMS.filter((i) => i.type === (list[1] === 'pages' ? 'page' : 'post') && (!slug || i.slug === slug));
      return json(items.map((i) => rest(origin, i)), { 'x-wp-total': String(items.length), 'x-wp-totalpages': '1' });
    }
    if (path === '/wp-json/wp/v2/media')
      return json([{ id: 31, source_url: `${origin}/wp-content/uploads/2024/03/garden.png`, alt_text: 'A planted border in late spring', mime_type: 'image/png', media_details: { width: 1, height: 1, sizes: {} } }], { 'x-wp-total': '1', 'x-wp-totalpages': '1' });
    if (path === '/wp-json/wp/v2/categories') return json([{ id: 3, name: 'Seasonal advice' }], { 'x-wp-total': '1', 'x-wp-totalpages': '1' });
    if (path === '/wp-json/wp/v2/tags') return json([], { 'x-wp-total': '0', 'x-wp-totalpages': '0' });
    if (path === '/wp-json/wp/v2/users') return json([{ id: 1, name: 'Sam Fern' }], { 'x-wp-total': '1', 'x-wp-totalpages': '1' });
    if (path.startsWith('/wp-json/')) return send(404, 'application/json', JSON.stringify({ code: 'rest_no_route' }));

    // ---- pages: trailing slash enforced like WordPress ----
    const item = ITEMS.find((i) => i.path === path);
    if (item) return send(200, 'text/html; charset=UTF-8', page(origin, item), { link: `<${origin}/wp-json/>; rel="https://api.w.org/"` });
    if (!path.endsWith('/') && ITEMS.some((i) => i.path === `${path}/`)) return send(301, 'text/html', '', { location: `${origin}${path}/` });
    return send(404, 'text/html; charset=UTF-8', notFound(origin));
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, requests, close: () => new Promise((r) => server.close(() => r())) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const site = await startFixtureSite(Number(process.argv[2] ?? 4401));
  console.log(`Fixture WordPress site on ${site.origin}`);
}
