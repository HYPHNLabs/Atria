// Step 2: extract. Pulls every page and entry, media, menus, forms and brand
// signals into the manifest. REST first (structured, complete metadata); the
// rendered page is always fetched too, for SEO fields and for builder pages
// whose REST content is unrendered shortcodes. Sites without REST fall back
// to rendered pages entirely (the CHWEB case).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio';
import { allowedByRobots, get, getJson } from '../http.ts';
import type { Audit, ContentEntry, Extraction, FormDef, MediaItem } from '../manifest.ts';
import { mainContent, snapshotHtml } from '../seo.ts';
import { fileKey, pathOf, sameSite } from '../urls.ts';
import type { Workspace } from '../workspace.ts';
import { cleanContent, extractForms, externallyHosted, hasRawShortcodes } from './clean.ts';
import { extractBrand, extractMenus } from './site.ts';
import { outline, playbookFor } from './layout.ts';
import { extractPopups, mergePopups } from './popups.ts';
import { elementorWidgets, readWxr, wxrSummary } from './wxr.ts';
import { detectFeatures } from '../audit/features.ts';
import { contentHtml } from '../audit/sample.ts';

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

export type ExtractOptions = { only?: string[]; limit?: number; wxr?: string };

export async function runExtract(audit: Audit, ws: Workspace, log: (s: string) => void, opts: ExtractOptions = {}): Promise<Extraction> {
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
  // Decide scope up front so a scoped run makes only the requests it needs.
  const allTargets = audit.inventory.filter((i) => !ARCHIVE_TYPES.has(i.type));
  const scopedTargets = opts.only?.length
    ? allTargets.filter((t) => new Set(opts.only!.map((p) => pathOf(new URL(p, origin).toString()))).has(t.path))
    : opts.limit && opts.limit < allTargets.length
      ? [...allTargets.filter((t) => audit.sample.some((s) => s.path === t.path)), ...allTargets.filter((t) => !audit.sample.some((s) => s.path === t.path))].slice(0, opts.limit)
      : allTargets;
  const scoped = scopedTargets.length < allTargets.length;

  if (audit.tech.restApi) {
    const types = (await getJson<Record<string, { rest_base?: string; slug: string; taxonomies?: string[] }>>(`${api}/types`)).data ?? {};
    for (const t of contentTypes) {
      const def = Object.values(types).find((x) => x.slug === t);
      if (!def?.rest_base) {
        warnings.push(`No REST endpoint for content type "${t}"; using rendered pages.`);
        continue;
      }
      const fields = '&_fields=id,slug,link,date,modified,author,parent,menu_order,template,featured_media,categories,tags,title,excerpt,content';
      if (scoped) {
        // Scoped run: look up only the requested entries by slug.
        for (const target of scopedTargets.filter((x) => x.type === t)) {
          const slug = target.path.split('/').filter(Boolean).pop();
          const r = slug ? await getJson<RestItem[]>(`${api}/${def.rest_base}?slug=${encodeURIComponent(slug)}${fields}`) : { data: null };
          for (const item of r.data ?? []) restByPath.set(pathOf(item.link), { type: t, item });
        }
        continue;
      }
      const items = await restAll<RestItem>(`${api}/${def.rest_base}`, fields, log);
      for (const item of items) restByPath.set(pathOf(item.link), { type: t, item });
    }
    for (const [tax, base] of [['category', 'categories'], ['tag', 'tags']] as const) {
      const terms = await restAll<{ id: number; name: string }>(`${api}/${base}`, '&_fields=id,name', log);
      termNames.set(tax, new Map(terms.map((x) => [x.id, decode(x.name)])));
    }
    for (const u of await restAll<{ id: number; name: string }>(`${api}/users`, '&_fields=id,name', log)) users.set(u.id, u.name);
    // The full media library is only listed for a whole-site run.
    const rawMedia = scoped ? [] : await restAll<{ id: number; source_url: string; alt_text?: string; mime_type?: string; media_details?: { width?: number; height?: number; sizes?: Record<string, { source_url: string }> } }>(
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
  const targets = [...scopedTargets];
  // Published entries missing from sitemaps still migrate (their URLs exist).
  if (!scoped)
    for (const [path, { type, item }] of restByPath) {
      if (!targets.some((t) => t.path === path) && allowedByRobots(item.link)) targets.push({ url: item.link, path, type, lastmod: item.modified ?? null, images: [], source: 'rest' });
    }
  const total = scoped ? allTargets.length : targets.length;
  if (scoped) log(`Extracting ${targets.length} of ${total} URLs (scoped)`);

  // WordPress export, if the owner provided one: drafts, private pages, raw builder data.
  const wxr = opts.wxr ? await readWxr(opts.wxr) : null;
  const wxrByPath = new Map((wxr?.items ?? []).filter((i) => i.path).map((i) => [i.path!, i]));
  if (wxr) log(`WXR: ${wxr.items.length} items`);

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
      const popups = extractPopups(r.body, t.path);
      const mainHtml = $.html(scope.children());
      const pageBuilders = detectFeatures([{ path: t.path, html: contentHtml(r.body) }], [], []).filter((f) => f.category === 'builder').map((f) => f.name);
      return { t, html: r.body, mainHtml, pageBuilders, popups, prev: rel('prev'), next: rel('next') };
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
    // REST can be thin when a theme or builder template renders the page:
    // prefer the rendered page whenever it carries clearly more text.
    const words = (h: string) => cheerio.load(h).text().split(/\s+/).filter(Boolean).length;
    const thinRest = rest && words(restHtml) < 0.5 * words(p.mainHtml) && words(p.mainHtml) > 50;
    const useRest = Boolean(rest && restHtml.trim() && !hasRawShortcodes(restHtml) && !thinRest);
    const sourceHtml = useRest ? restHtml : p.mainHtml;
    // Playbook per page: the builder its own content uses, else blocks/classic.
    const playbook = playbookFor(p.pageBuilders, audit.themeType);
    const builder = p.pageBuilders.find((b) => b !== 'Block editor (Gutenberg)') ?? (/wp-block-/.test(sourceHtml) ? 'Gutenberg' : null);
    const layout = outline(playbook === 'blocks' || playbook === 'classic' ? sourceHtml : p.mainHtml, playbook);
    const wx = wxrByPath.get(t.path);
    if (wx?.meta._elementor_data && wx.meta._elementor_data !== '[]') {
      const w = elementorWidgets(wx.meta._elementor_data);
      if (Object.keys(w).length) layout.push({ index: layout.length, role: 'other', heading: 'Elementor data (WXR)', columns: 0, widgets: Object.entries(w).map(([type, count]) => ({ type, count })), images: 0, buttons: 0, words: 0, background: false, html: '', cols: [], bgImage: null, spans: [] });
    }
    // Each section keeps its own cleaned markup so templates can rebuild it as a component.
    for (const sec of layout) {
      if (sec.html) sec.html = cleanContent(sec.html, t.url, origin, formIds).html;
      sec.cols = sec.cols.map((c) => cleanContent(c, t.url, origin, formIds).html).filter((c) => c.trim());
      if (sec.bgImage) {
        try {
          const abs = new URL(sec.bgImage, t.url).toString();
          sec.bgImage = sameSite(abs, origin) ? pathOf(abs) : abs;
        } catch {
          sec.bgImage = null;
        }
      }
    }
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
      playbook,
      layout,
      status: wx?.status ?? 'publish',
      seo: { title: seo.title, description: seo.description, robots: seo.robots, canonical: seo.canonical, og: seo.og, twitter: seo.twitter, hreflang: seo.hreflang, schemaTypes: seo.schemaTypes, jsonLd: seo.jsonLd },
      source: useRest ? 'rest' : 'scrape',
    });
  }
  // Drafts and private items exist only in the export; they migrate unpublished.
  if (wxr && !opts.only?.length) {
    const have = new Set(entries.map((e) => e.path));
    for (const i of wxr.items) {
      if (!['post', 'page'].includes(i.type) && !contentTypes.includes(i.type)) continue;
      if (i.status === 'publish' || (i.path && have.has(i.path)) || !i.content.trim()) continue;
      const cleaned = cleanContent(i.content, origin + '/', origin, formIds);
      entries.push({
        id: i.id, type: i.type, slug: i.path?.split('/').filter(Boolean).pop() ?? `${i.type}-${i.id}`, path: i.path ?? `/?p=${i.id}`, url: origin + (i.path ?? `/?p=${i.id}`),
        title: i.title, date: i.date, modified: null, author: null, excerpt: i.excerpt || null, terms: i.terms, featuredImage: null, template: i.meta._wp_page_template ?? null,
        parent: null, order: null, prev: null, next: null, html: cleaned.html, markdown: cleaned.markdown, builder: i.meta._elementor_data ? 'Elementor' : null,
        playbook: i.meta._elementor_data ? 'elementor' : i.content.includes('<!-- wp:') ? 'blocks' : 'classic', layout: [], status: i.status,
        seo: { title: i.meta._yoast_wpseo_title ?? i.meta.rank_math_title ?? null, description: i.meta._yoast_wpseo_metadesc ?? i.meta.rank_math_description ?? null, robots: null, canonical: null, og: {}, twitter: {}, hreflang: [], schemaTypes: [], jsonLd: [] },
        source: 'wxr',
      });
    }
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
    scope: { only: opts.only ?? null, limit: opts.limit ?? null, total },
    popups: mergePopups(pages.map((p) => p?.popups ?? [])),
    wxr: wxr ? (wxrSummary(wxr) as Record<string, unknown>) : null,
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
