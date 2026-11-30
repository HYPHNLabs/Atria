// RSS feed for the same content types WordPress fed. The Worker serves it
// at /feed/ (the old URL) with the RSS content type.
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { site } from '../lib/site';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const GET: APIRoute = async () => {
  const items = (await getCollection('entries'))
    .filter((e) => site.feedTypes.includes(e.data.type))
    .sort((a, b) => (b.data.date ?? '').localeCompare(a.data.date ?? ''))
    .slice(0, 20);
  const body = items
    .map((e) => {
      const link = new URL(e.data.path, site.origin).toString();
      return `<item><title>${esc(e.data.title)}</title><link>${esc(link)}</link><guid>${esc(link)}</guid>${e.data.date ? `<pubDate>${new Date(e.data.date).toUTCString()}</pubDate>` : ''}${e.data.excerpt ? `<description>${esc(e.data.excerpt)}</description>` : ''}</item>`;
    })
    .join('');
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${esc(site.name)}</title><link>${esc(site.origin)}/</link><description>${esc(site.tagline ?? site.name)}</description>${body}</channel></rss>\n`,
    { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } },
  );
};
