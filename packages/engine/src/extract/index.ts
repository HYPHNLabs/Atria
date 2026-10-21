// Step 2: extract. Pulls every page and entry, media, menus, forms and brand
// signals into the manifest. REST first (structured, complete metadata); the
// rendered page is always fetched too, for SEO fields and for builder pages
// whose REST content is unrendered shortcodes. Sites without REST fall back
// to rendered pages entirely (the CHWEB case).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio';
import { get, getJson } from '../http.ts';
import type { Audit, ContentEntry, Extraction, FormDef, MediaItem } from '../manifest.ts';
import { mainContent, snapshotHtml } from '../seo.ts';
import { fileKey, pathOf, sameSite } from '../urls.ts';
import type { Workspace } from '../workspace.ts';
import { cleanContent, extractForms, externallyHosted, hasRawShortcodes } from './clean.ts';
import { extractBrand, extractMenus } from './site.ts';

const ARCHIVE_TYPES = new Set(['category', 'tag', 'author', 'archive', 'other']);

type RestItem = {
  id: number;
  slug: string;
  link: string;
  date?: string;
  modified?: string;
  author?: number;
  parent?: number;
  menu_order?: number;
  template?: string;
  featured_media?: number;
  categories?: number[];
  tags?: number[];
  title?: { rendered: string };
  excerpt?: { rendered: string };
  content?: { rendered: string };
};

const decode = (s: string) => cheerio.load(`<p>${s}</p>`)('p').text().trim();

async function restAll<T>(base: string, query: string, log: (s: string) => void): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page < 200; page++) {
    const r = await getJson<T[]>(`${base}${base.includes('?') ? '&' : '?'}per_page=100&page=${page}${query}`);
    if (!Array.isArray(r.data) || r.data.length === 0) break;
    out.push(...r.data);
    const pages = Number(r.headers['x-wp-totalpages'] ?? 1);
    if (page >= pages) break;
  }
  if (out.length) log(`REST ${base.split('/wp-json/')[1]}: ${out.length}`);
  return out;
}

export async function runExtract(audit: Audit, ws: Workspace, log: (s: string) => void): Promise<Extraction> {
  const origin = audit.origin;
  const warnings: string[] = [];
  const api = `${origin}/wp-json/wp/v2`;

  // ---- REST: types, records, terms, users, media ----
  const restByPath = new Map<string, { type: string; item: RestItem }>();
  const termNames = new Map<string, Map<number, string>>();
  const users = new Map<number, string>();
  let media: MediaItem[] = [];
  const mediaById = new Map<number, string>();
  const contentTypes = [...new Set(audit.inventory.map((i) => i.type))].filter((t) => !ARCHIVE_TYPES.has(t));

  if (audit.tech.restApi) {
    const types = (await getJson<Record<string, { rest_base?: string; slug: string; taxonomies?: string[] }>>(`${api}/types`)).data ?? {};
    for (const t of contentTypes) {
      const def = Object.values(types).find((x) => x.slug === t);
      if (!def?.rest_base) {
        warnings.push(`No REST endpoint for content type "${t}"; using rendered pages.`);
        continue;
      }
      const items = await restAll<RestItem>(`${api}/${def.rest_base}`, '&_fields=id,slug,link,date,modified,author,parent,menu_order,template,featured_media,categories,tags,title,excerpt,content', log);
      for (const item of items) restByPath.set(pathOf(item.link), { type: t, item });
    }
    for (const [tax, base] of [['category', 'categories'], ['tag', 'tags']] as const) {
      const terms = await restAll<{ id: number; name: string }>(`${api}/${base}`, '&_fields=id,name', log);
      termNames.set(tax, new Map(terms.map((x) => [x.id, decode(x.name)])));
    }
    for (const u of await restAll<{ id: number; name: string }>(`${api}/users`, '&_fields=id,name', log)) users.set(u.id, u.name);
    const rawMedia = await restAll<{ id: number; source_url: string; alt_text?: string; mime_type?: string; media_details?: { width?: number; height?: number; sizes?: Record<string, { source_url: string }> } }>(
      `${api}/media`,
      '&_fields=id,source_url,alt_text,mime_type,media_details',
      log,
    );
    const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : null);
    for (const m of rawMedia) mediaById.set(m.id, m.source_url);
    // Builders store oEmbeds (YouTube, Flickr…) as media items; only local files move.
    media = rawMedia.filter((m) => sameSite(m.source_url, origin)).map((m) => ({
      url: m.source_url,
      path: pathOf(m.source_url),
      alt: m.alt_text || null,
      mime: m.mime_type ?? null,
      width: num(m.media_details?.width),
      height: num(m.media_details?.height),
      sizes: Object.values(m.media_details?.sizes ?? {}).map((s) => pathOf(s.source_url)),
    }));
  } else {
    warnings.push('REST API not reachable: all content taken from rendered pages (lower confidence; ask for a WXR export).');
  }

  // ---- Rendered pages: SEO fields, builder content, forms ----
  const targets = audit.inventory.filter((i) => !ARCHIVE_TYPES.has(i.type));
  // Published entries missing from sitemaps still migrate (their URLs exist).
  for (const [path, { type, item }] of restByPath) {
    if (!targets.some((t) => t.path === path)) targets.push({ url: item.link, path, type, lastmod: item.modified ?? null, images: [], source: 'rest' });
  }

  const formsBySig = new Map<string, FormDef>();
  const pages = await Promise.all(
    targets.map(async (t) => {
      const r = await get(t.url, { accept: 'text/html' });
      if (r.status !== 200) {
        warnings.push(`${t.path}: HTTP ${r.status} when fetching the rendered page.`);
        return null;
      }
      const $ = cheerio.load(r.body);
      const scope = mainContent($);
      // Forms outside the content area (footer blocks, popups) belong to the whole site.
      const outside = $('body').clone();
      outside.find('article, main, [role=main], .entry-content, .post-content').remove();
      const siteForms = extractForms($, outside, t.path, 'site');
      const found = [...extractForms($, scope, t.path), ...siteForms];
      for (const f of found) {
        const existing = formsBySig.get(f.id);
        if (!existing) formsBySig.set(f.id, f);
        else {
          if (!existing.foundOn.includes(t.path)) existing.foundOn.push(t.path);
          if (f.placement === 'site') existing.placement = 'site';
        }
      }
      const rel = (k: string) => {
        const href = $(`a[rel~="${k}"], link[rel~="${k}"]`).first().attr('href');
        return href && sameSite(new URL(href, t.url).toString(), origin) ? pathOf(new URL(href, t.url).toString()) : null;
      };
      return { t, html: r.body, mainHtml: $.html(scope.children()), prev: rel('prev'), next: rel('next') };
    }),
  );
  const forms = [...formsBySig.values()].map((f, i) => ({ ...f, id: `form-${i + 1}` }));
  const formIds = new Map([...formsBySig.keys()].map((sig, i) => [sig, `form-${i + 1}`]));
  for (const f of forms) {
    if (f.plugin === 'unknown') warnings.push(`A form on ${f.foundOn[0]} has an unrecognised provider; needs a manual replacement decision.`);
    else if (!externallyHosted(f.plugin)) warnings.push(`${f.plugin} form on ${f.foundOn.join(', ')} needs a replacement (Worker + Turnstile + email).`);
  }

  const entries: ContentEntry[] = [];
  for (const p of pages) {
    if (!p) continue;
    const { t } = p;
    const rest = restByPath.get(t.path);
    const seo = snapshotHtml(p.html, t.url, origin);
    const restHtml = rest?.item.content?.rendered ?? '';
    const useRest = Boolean(rest && restHtml.trim() && !hasRawShortcodes(restHtml));
    const sourceHtml = useRest ? restHtml : p.mainHtml;
    const builder = audit.tech.builders.find((b) => b !== 'Gutenberg' && !useRest) ?? (/wp-block-/.test(sourceHtml) ? 'Gutenberg' : null);
    const cleaned = cleanContent(sourceHtml, t.url, origin, formIds);
    if (!cleaned.markdown && t.type !== 'page') warnings.push(`${t.path}: no content extracted.`);

    const item = rest?.item;
    const featured = item?.featured_media ? mediaById.get(item.featured_media) ?? null : null;
    entries.push({
      id: item ? String(item.id) : t.path,
      type: t.type,
      slug: item?.slug ?? (t.path.split('/').filter(Boolean).pop() || 'home'),
      path: t.path,
      url: t.url,
      title: item?.title ? decode(item.title.rendered) : (seo.h1[0] ?? seo.title ?? t.path),
      date: item?.date ?? seo.og['article:published_time'] ?? null,
      modified: item?.modified ?? seo.og['article:modified_time'] ?? t.lastmod,
      author: item?.author ? users.get(item.author) ?? null : null,
      excerpt: item?.excerpt ? decode(item.excerpt.rendered) || null : null,
      terms: {
        ...(item?.categories?.length ? { category: item.categories.map((id) => termNames.get('category')?.get(id) ?? String(id)) } : {}),
        ...(item?.tags?.length ? { tag: item.tags.map((id) => termNames.get('tag')?.get(id) ?? String(id)) } : {}),
      },
      featuredImage: featured ?? seo.og['og:image'] ?? null,
      template: item?.template || null,
      parent: item?.parent ? String(item.parent) : null,
      order: item?.menu_order ?? null,
      // Paged archives also use rel=prev/next; only keep entry-to-entry links.
      prev: t.type !== 'page' && p.prev && !/\/page\/\d+/.test(p.prev) ? p.prev : null,
      next: t.type !== 'page' && p.next && !/\/page\/\d+/.test(p.next) ? p.next : null,
      html: cleaned.html,
      markdown: cleaned.markdown,
      builder,
      seo: { title: seo.title, description: seo.description, robots: seo.robots, canonical: seo.canonical, og: seo.og, twitter: seo.twitter, hreflang: seo.hreflang, schemaTypes: seo.schemaTypes, jsonLd: seo.jsonLd },
      source: useRest ? 'rest' : 'scrape',
    });
  }
  entries.sort((a, b) => a.type.localeCompare(b.type) || a.path.localeCompare(b.path));

  // Images referenced in content but missing from the media library
  // (e.g. theme assets, or REST unavailable) still need to move.
  const known = new Set(media.flatMap((m) => [m.path, ...m.sizes]));
  for (const e of entries) {
    const $ = cheerio.load(e.html);
    $('img[src]').each((_, el) => {
      const src = $(el).attr('src')!;
      if (src.startsWith('/') && !known.has(src.split('?')[0])) {
        known.add(src);
        media.push({ url: origin + src, path: src, alt: $(el).attr('alt') ?? null, mime: null, width: null, height: null, sizes: [] });
      }
    });
  }

  // ---- Site-level: identity, menus, brand ----
  const home = pages.find((p) => p?.t.path === '/') ?? (await get(origin + '/', { accept: 'text/html' }).then((r) => ({ html: r.body })));
  const $home = cheerio.load(home!.html);
  const rest = (await getJson<{ name?: string; description?: string }>(`${origin}/wp-json/`)).data;
  const menus = extractMenus($home, origin);
  const brand = await extractBrand($home, origin);
  const logo = $home('header img, .logo img, .navbar-brand img, .custom-logo').first().attr('src') ?? null;
  const favicon = $home('link[rel~="icon"]').first().attr('href') ?? null;

  const method = entries.every((e) => e.source === 'rest') ? 'rest' : entries.every((e) => e.source === 'scrape') ? 'scrape' : 'mixed';
  const extraction: Extraction = {
    extractedAt: new Date().toISOString(),
    method,
    site: {
      name: rest?.name ? decode(rest.name) : ($home('meta[property="og:site_name"]').attr('content') ?? null),
      tagline: rest?.description ? decode(rest.description) || null : null,
      language: $home('html').attr('lang') ?? null,
      favicon: favicon && sameSite(new URL(favicon, origin).toString(), origin) ? pathOf(new URL(favicon, origin).toString()) : favicon,
      logo: logo ? new URL(logo, origin).toString() : null,
    },
    entries,
    media,
    menus,
    forms,
    brand,
    warnings,
  };

  // Human-readable copies for review: one Markdown file per entry.
  for (const e of entries) {
    const file = join(ws.contentDir, e.type, `${fileKey(e.path)}.md`);
    await mkdir(join(ws.contentDir, e.type), { recursive: true });
    const fm = [`title: ${JSON.stringify(e.title)}`, `path: ${JSON.stringify(e.path)}`, `source: ${e.source}`, e.builder ? `builder: ${e.builder}` : null, e.date ? `date: ${e.date}` : null]
      .filter(Boolean)
      .join('\n');
    await writeFile(file, `---\n${fm}\n---\n\n${e.markdown}\n`);
  }
  log(`Wrote ${entries.length} Markdown files to ${ws.contentDir}`);
  return extraction;
}
