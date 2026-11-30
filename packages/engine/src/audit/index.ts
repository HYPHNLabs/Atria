// Step 1: audit. Given only a URL, inventories the site and decides whether
// and how it can be migrated. Read-only against the customer's site.
import { allowedByRobots, get, getJson } from '../http.ts';
import { Audit, type InventoryUrl } from '../manifest.ts';
import { discoverSitemaps, typeFromSitemap, typeFromUrl } from '../sitemap.ts';
import { originOf, pathOf } from '../urls.ts';
import { fingerprint } from './fingerprint.ts';
import { scoreAudit } from './score.ts';
import { detectFeatures, themeType } from './features.ts';
import { hostInfo } from './host.ts';
import { contentHtml, fetchSample, pickSample, seoHealth } from './sample.ts';
import { plan, readiness } from './readiness.ts';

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
  const finalOrigin = new URL(home.url).origin + new URL(origin).pathname.replace(/\/$/, '');
  if (finalOrigin !== origin) log(`Site redirects to ${finalOrigin}; using that.`);

  const robotsRes = await get(new URL(finalOrigin).origin + '/robots.txt', { accept: 'text/plain' });
  const robots = robotsRes.status === 200 ? { found: true, ...parseRobots(robotsRes.body) } : { found: false, sitemaps: [], disallowAll: false };

  const rest = await getJson<{ namespaces?: string[]; name?: string }>(finalOrigin + '/wp-json/');
  const namespaces = Array.isArray(rest.data?.namespaces) ? rest.data!.namespaces! : [];
  const tech = fingerprint(home.body, home.headers, namespaces, namespaces.includes('wp/v2'));
  log(`Detected: ${tech.wordpress ? `WordPress ${tech.version ?? ''}` : 'not WordPress'}; theme ${tech.theme ?? '?'}; builders ${tech.builders.join(', ') || 'none'}`);

  const { sitemaps, urls, truncated, listed } = await discoverSitemaps(finalOrigin, robots.sitemaps);
  log(`Sitemaps: ${sitemaps.length} files, ${urls.length} URLs`);

  // URLs robots.txt disallows are left out of the migration's view entirely.
  const blocked = urls.filter((u) => !allowedByRobots(u.loc));
  const inventory: InventoryUrl[] = urls.filter((u) => allowedByRobots(u.loc)).map((u) => {
    const path = pathOf(u.loc);
    const fromName = typeFromSitemap(u.sitemap);
    const type = fromName === 'generic' ? typeFromUrl(path) : fromName;
    // A custom type's sitemap often lists its archive (/podcast/) too.
    return { url: u.loc, path, type: type !== 'page' && path === `/${type}/` ? 'archive' : type, lastmod: u.lastmod, images: u.images, source: u.sitemap };
  });
  // Homepage is sometimes missing from sitemaps but always exists.
  const homePath = pathOf(finalOrigin + '/');
  if (!inventory.some((i) => i.path === homePath)) inventory.unshift({ url: finalOrigin + '/', path: homePath, type: 'page', lastmod: null, images: [], source: 'extra' });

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

  if (tech.restApi) {
    const media = await get(`${finalOrigin}/wp-json/wp/v2/media?per_page=1&_fields=id`, { accept: 'application/json' });
    const total = Number(media.headers['x-wp-total']);
    if (Number.isFinite(total)) counts.media = total;
  }

  // ---- Sample-based deep read: features, builders, SEO health ----
  const sample = pickSample(inventory);
  log(`Reading a sample of ${sample.length} pages (not the whole site)`);
  const sampled = await fetchSample(sample, finalOrigin);
  const pagesHtml = [{ path: '/', html: home.body }, ...sampled.filter((p) => p.path !== '/' && p.html).map((p) => ({ path: p.path, html: p.html }))];
  const features = detectFeatures(pagesHtml, tech.plugins, namespaces);
  const builderIds = features.filter((f) => f.category === 'builder').map((f) => f.id);
  const tt = themeType(home.body);
  const nonBlockBuilders = features.filter((f) => f.category === 'builder' && f.id !== 'gutenberg');
  const extractPlaybook = nonBlockBuilders.length ? nonBlockBuilders.map((b) => b.name).join(' + ') : tt === 'block' ? 'block theme' : builderIds.includes('gutenberg') ? 'classic theme with blocks' : 'classic theme';
  const host = await hostInfo(finalOrigin, home.headers);
  const seo = seoHealth(sampled);
  log(`Features: ${features.length} detected; playbook: ${extractPlaybook}; DNS: ${host.dnsProvider ?? '?'}`);

  const scored = scoreAudit(tech, counts, sitemaps.length > 0);
  if (truncated) scored.findings.unshift({ severity: 'info', area: 'content', message: `Large site: counts come from the first ${sitemaps.length} of ${listed} sitemap files (${urls.length} URLs read). A full inventory runs during extraction.` });
  const effortScore = features.reduce((s, f) => s + ({ none: 0, S: 0, M: 1, L: 2, XL: 4 } as Record<string, number>)[f.effort], 0);
  if (effortScore >= 3) scored.complexity.reasons.push(`${features.filter((f) => ['M', 'L', 'XL'].includes(f.effort)).map((f) => f.name).join(', ')} need real rebuild work`);
  if (host.notFound.soft404) scored.findings.push({ severity: 'high', area: 'seo', message: 'Unknown URLs return 200 (soft 404). The new site will return real 404s.' });
  if (host.httpsRedirect === false) scored.findings.push({ severity: 'warn', area: 'seo', message: 'http:// does not redirect to https://.' });
  for (const f of features.filter((x) => x.blocker)) scored.findings.push({ severity: 'block', area: 'scope', message: `${f.name}: ${f.becomes}` });
  const readinessItems = readiness(features, host, tech.restApi, counts, tech.analytics);
  const steps = plan(features, readinessItems, extractPlaybook, scored.milestone);
  if (internalTypes.length)
    scored.findings.push({ severity: 'info', area: 'content', message: `Non-public content types (layout blocks or templates, not pages): ${internalTypes.join(', ')}. Their output is captured from the rendered pages.` });
  // Entries robots.txt hides are listed in sitemaps, just not read: not "missing".
  const listedOf = (t: string) => inventory.filter((i) => i.type === t).length + blocked.filter((u) => typeFromSitemap(u.sitemap) === t).length;
  const unlisted = Object.entries(counts).filter(([t, n]) => t !== 'media' && n > listedOf(t));
  if (unlisted.length)
    scored.findings.push({ severity: 'warn', area: 'seo', message: `Published entries missing from sitemaps: ${unlisted.map(([t, n]) => `${t} ${n - listedOf(t)}`).join(', ')}. They will be migrated and their URLs kept.` });
  if (blocked.length)
    scored.findings.push({ severity: 'warn', area: 'content', message: `${blocked.length} sitemap URL${blocked.length === 1 ? ' is' : 's are'} disallowed by robots.txt and ${blocked.length === 1 ? 'was' : 'were'} not read (e.g. ${pathOf(blocked[0].loc)}). If they should migrate, allow AtriaBot in robots.txt or provide a WXR export.` });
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
    // Per page, only the content area counts: themes use builder markup in headers/footers too.
    sample: sampled.map((p) => ({ path: p.path, type: p.type, status: p.status, builders: p.html ? detectFeatures([{ path: p.path, html: contentHtml(p.html) }], [], []).filter((f) => f.category === 'builder').map((f) => f.name) : [] })),
    themeType: tt,
    extractPlaybook,
    features,
    host,
    seo,
    readiness: readinessItems,
    plan: steps,
  });
}
