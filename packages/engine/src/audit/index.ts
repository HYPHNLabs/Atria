// Step 1: audit. Given only a URL, inventories the site and decides whether
// and how it can be migrated. Read-only against the customer's site.
import { get, getJson } from '../http.ts';
import { Audit, type InventoryUrl } from '../manifest.ts';
import { discoverSitemaps, typeFromSitemap } from '../sitemap.ts';
import { originOf, pathOf } from '../urls.ts';
import { fingerprint } from './fingerprint.ts';
import { scoreAudit } from './score.ts';

export function parseRobots(txt: string) {
  const sitemaps = [...txt.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  // "Disallow: /" under "User-agent: *" means the owner blocks all crawling.
  let inStar = false;
  let disallowAll = false;
  for (const line of txt.split('\n')) {
    const [k, ...rest] = line.split(':');
    const key = k?.trim().toLowerCase();
    const val = rest.join(':').trim();
    if (key === 'user-agent') inStar = val === '*';
    else if (inStar && key === 'disallow' && val === '/') disallowAll = true;
  }
  return { sitemaps, disallowAll };
}

export async function runAudit(input: string, log: (s: string) => void = () => {}): Promise<Audit> {
  const origin = originOf(input);
  log(`Auditing ${origin}`);

  const home = await get(origin + '/', { accept: 'text/html' });
  if (home.status === 0) throw new Error(`Could not reach ${origin}: ${home.body}`);
  // Follow a host redirect (e.g. apex → www) so everything uses the canonical origin.
  const finalOrigin = new URL(home.url).origin;
  if (finalOrigin !== origin) log(`Site redirects to ${finalOrigin}; using that.`);

  const robotsRes = await get(finalOrigin + '/robots.txt', { accept: 'text/plain' });
  const robots = robotsRes.status === 200 ? { found: true, ...parseRobots(robotsRes.body) } : { found: false, sitemaps: [], disallowAll: false };

  const rest = await getJson<{ namespaces?: string[]; name?: string }>(finalOrigin + '/wp-json/');
  const namespaces = Array.isArray(rest.data?.namespaces) ? rest.data!.namespaces! : [];
  const tech = fingerprint(home.body, home.headers, namespaces, namespaces.includes('wp/v2'));
  log(`Detected: ${tech.wordpress ? `WordPress ${tech.version ?? ''}` : 'not WordPress'}; theme ${tech.theme ?? '?'}; builders ${tech.builders.join(', ') || 'none'}`);

  const { sitemaps, urls } = await discoverSitemaps(finalOrigin, robots.sitemaps);
  log(`Sitemaps: ${sitemaps.length} files, ${urls.length} URLs`);

  const inventory: InventoryUrl[] = urls.map((u) => {
    const path = pathOf(u.loc);
    const type = typeFromSitemap(u.sitemap);
    // A custom type's sitemap often lists its archive (/podcast/) too.
    return { url: u.loc, path, type: type !== 'page' && path === `/${type}/` ? 'archive' : type, lastmod: u.lastmod, images: u.images, source: u.sitemap };
  });
  // Homepage is sometimes missing from sitemaps but always exists.
  if (!inventory.some((i) => i.path === '/')) inventory.unshift({ url: finalOrigin + '/', path: '/', type: 'page', lastmod: null, images: [], source: 'extra' });

  // REST totals catch published content the sitemaps leave out (e.g.
  // noindexed posts). Types with no public URLs (theme layout blocks,
  // templates) are builder internals: reported, never counted as content.
  const counts: Record<string, number> = {};
  for (const i of inventory) counts[i.type] = (counts[i.type] ?? 0) + 1;
  const internalTypes: string[] = [];
  if (tech.restApi) {
    const types = await getJson<Record<string, { rest_base?: string; slug: string }>>(finalOrigin + '/wp-json/wp/v2/types');
    for (const t of Object.values(types.data ?? {})) {
      if (!t.rest_base || ['attachment', 'wp_block', 'wp_template', 'wp_template_part', 'wp_navigation', 'wp_global_styles', 'wp_font_family', 'wp_font_face', 'nav_menu_item'].includes(t.slug)) continue;
      const r = await get(`${finalOrigin}/wp-json/wp/v2/${t.rest_base}?per_page=1&_fields=id,link`, { accept: 'application/json' });
      const total = Number(r.headers['x-wp-total']);
      if (!Number.isFinite(total) || total === 0) continue;
      const public_ = counts[t.slug] !== undefined || ['post', 'page'].includes(t.slug);
      if (!public_) {
        internalTypes.push(`${t.slug} (${total})`);
        continue;
      }
      if (total > counts[t.slug]!) counts[t.slug] = total;
    }
  }

  const scored = scoreAudit(tech, counts, sitemaps.length > 0);
  if (internalTypes.length)
    scored.findings.push({ severity: 'info', area: 'content', message: `Non-public content types (layout blocks or templates, not pages): ${internalTypes.join(', ')}. Their output is captured from the rendered pages.` });
  const unlisted = Object.entries(counts).filter(([t, n]) => n > inventory.filter((i) => i.type === t).length);
  if (unlisted.length)
    scored.findings.push({ severity: 'warn', area: 'seo', message: `Published entries missing from sitemaps: ${unlisted.map(([t, n]) => `${t} ${n - inventory.filter((i) => i.type === t).length}`).join(', ')}. They will be migrated and their URLs kept.` });
  if (robots.disallowAll) scored.findings.unshift({ severity: 'warn', area: 'seo', message: 'robots.txt blocks all crawlers (Disallow: /). Check this is intended before migrating.' });

  return Audit.parse({
    origin: finalOrigin,
    auditedAt: new Date().toISOString(),
    tech,
    inventory,
    counts,
    sitemaps,
    robots,
    ...scored,
  });
}
