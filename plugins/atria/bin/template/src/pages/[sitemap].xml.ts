// Sitemaps keep the old file names (page-sitemap.xml, sitemap_index.xml…)
// because robots.txt, Search Console and other sites already point at them.
import type { APIRoute } from 'astro';
import { site } from '../lib/site';

export function getStaticPaths() {
  const names = Object.keys(site.sitemaps).map((n) => n.replace(/\.xml$/, ''));
  if (site.sitemapIndex) names.push(site.sitemapIndex.replace(/\.xml$/, ''));
  return names.map((sitemap) => ({ params: { sitemap } }));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const GET: APIRoute = ({ params }) => {
  const name = `${params.sitemap}.xml`;
  const headers = { 'Content-Type': 'application/xml; charset=utf-8' };
  if (name === site.sitemapIndex) {
    const body = Object.keys(site.sitemaps)
      .map((n) => `<sitemap><loc>${esc(new URL(n, site.origin).toString())}</loc></sitemap>`)
      .join('');
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</sitemapindex>\n`, { headers });
  }
  const urls = site.sitemaps[name] ?? [];
  const body = urls
    .map(
      (u) =>
        `<url><loc>${esc(new URL(u.loc, site.origin).toString())}</loc>${u.lastmod ? `<lastmod>${esc(u.lastmod)}</lastmod>` : ''}${u.images
          .map((i) => `<image:image><image:loc>${esc(new URL(i, site.origin).toString())}</image:loc></image:image>`)
          .join('')}</url>`,
    )
    .join('');
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${body}</urlset>\n`,
    { headers },
  );
};
