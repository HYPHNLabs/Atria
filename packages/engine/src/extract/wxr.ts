// WordPress export (WXR) reader. A WXR file (Tools → Export) carries what the
// public site can't show: drafts and private pages, raw block markup, and
// builder data stored in post meta (Elementor's _elementor_data JSON,
// WPBakery's raw shortcodes), plus SEO plugin fields.
import { readFile } from 'node:fs/promises';
import * as cheerio from 'cheerio';
import { pathOf } from '../urls.ts';

export type WxrItem = {
  id: string;
  type: string;
  status: string;
  title: string;
  path: string | null;
  date: string | null;
  content: string; // raw post_content (blocks or shortcodes)
  excerpt: string;
  meta: Record<string, string>;
  terms: Record<string, string[]>;
  attachmentUrl: string | null;
};

export type Wxr = { site: { title: string | null; link: string | null; language: string | null }; items: WxrItem[] };

export async function readWxr(file: string): Promise<Wxr> {
  const xml = await readFile(file, 'utf8');
  const $ = cheerio.load(xml, { xml: true });
  const items: WxrItem[] = $('item')
    .map((_, el) => {
      const it = $(el);
      const meta: Record<string, string> = {};
      it.find('wp\\:postmeta').each((_, m) => {
        const k = $(m).find('wp\\:meta_key').text();
        if (k) meta[k] = $(m).find('wp\\:meta_value').text();
      });
      const terms: Record<string, string[]> = {};
      it.find('category').each((_, c) => {
        const domain = $(c).attr('domain') ?? 'category';
        (terms[domain] ??= []).push($(c).text());
      });
      const link = it.find('link').first().text().trim();
      return {
        id: it.find('wp\\:post_id').text(),
        type: it.find('wp\\:post_type').text(),
        status: it.find('wp\\:status').text(),
        title: it.find('title').first().text(),
        path: link ? pathOf(link) : null,
        date: it.find('wp\\:post_date_gmt').text() || it.find('wp\\:post_date').text() || null,
        content: it.find('content\\:encoded').text(),
        excerpt: it.find('excerpt\\:encoded').text(),
        meta,
        terms,
        attachmentUrl: it.find('wp\\:attachment_url').text() || null,
      };
    })
    .get();
  return { site: { title: $('channel > title').first().text() || null, link: $('channel > link').first().text() || null, language: $('channel > language').first().text() || null }, items };
}

/** What the export adds over the public site, for the extraction report. */
export function wxrSummary(w: Wxr) {
  const byTypeStatus: Record<string, Record<string, number>> = {};
  for (const i of w.items) {
    if (['nav_menu_item', 'revision', 'customize_changeset', 'oembed_cache', 'wp_global_styles', 'custom_css'].includes(i.type)) continue;
    (byTypeStatus[i.type] ??= {})[i.status] = (byTypeStatus[i.type]?.[i.status] ?? 0) + 1;
  }
  const elementor = w.items.filter((i) => i.meta._elementor_data && i.meta._elementor_data !== '[]').length;
  const shortcodes = w.items.filter((i) => /\[(vc_|et_pb_|fusion_)/.test(i.content)).length;
  const blocks = w.items.filter((i) => i.content.includes('<!-- wp:')).length;
  const seoMeta = w.items.filter((i) => Object.keys(i.meta).some((k) => /^(_yoast_wpseo_|rank_math_|_aioseo_)/.test(k))).length;
  return { byTypeStatus, elementor, shortcodes, blocks, seoMeta, attachments: w.items.filter((i) => i.type === 'attachment').length };
}

/** Elementor's stored layout: count widget types from _elementor_data JSON. */
export function elementorWidgets(json: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const walk = (nodes: unknown) => {
    if (!Array.isArray(nodes)) return;
    for (const n of nodes as { elType?: string; widgetType?: string; elements?: unknown }[]) {
      if (n.elType === 'widget' && n.widgetType) counts[n.widgetType] = (counts[n.widgetType] ?? 0) + 1;
      walk(n.elements);
    }
  };
  try {
    walk(JSON.parse(json));
  } catch {
    /* malformed meta: ignore */
  }
  return counts;
}
