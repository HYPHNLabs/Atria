// SEO report: the frozen search footprint and the decisions it asks for.
import type { SeoPlan } from '../seo/plan.ts';

const SEV: Record<string, string> = { high: '🔴 high', warn: '🟠 check', info: '⚪ info' };

export function seoMarkdown(p: SeoPlan): string {
  const L: string[] = [];
  const host = new URL(p.origin).host;
  const count = (a: string) => p.urls.filter((u) => u.action === a).length;
  L.push(`# SEO freeze — ${host}`, '', `Frozen ${p.frozenAt.slice(0, 16).replace('T', ' ')} UTC${p.scoped ? ' · **sample only (not the whole site)**' : ''}. Nothing on the old site changes; this is the reference the new site is checked against.`, '');

  L.push('## Search footprint', '', '| | |', '|---|---|');
  L.push(`| URLs frozen | ${p.urls.length}: ${count('keep')} live, ${count('redirect')} redirecting, ${count('gone')} gone${count('review') ? `, ${count('review')} to review` : ''} |`);
  L.push(`| Redirects to carry over | ${p.redirects.length} (${['site', 'plugin', 'search-console'].map((s) => `${p.redirects.filter((r) => r.source === s).length} ${s}`).join(' · ')}) |`);
  L.push(`| Sitemaps (names kept) | ${p.sitemaps.map((s) => `\`${s.name}\` (${s.urls})`).join(', ') || 'none'}${p.sitemapIndex ? ` · index \`${p.sitemapIndex}\`` : ''} |`);
  L.push(`| robots.txt | ${p.robots.present ? `present, points to ${p.robots.sitemapRefs.join(', ') || 'no sitemap'}` : 'missing'}${p.robots.blocksAll ? ' · **blocks all crawlers**' : ''} |`);
  L.push(`| Feeds | ${Object.entries(p.feeds).map(([f, s]) => `\`${f}\` ${s}`).join(' · ')} |`);
  L.push(`| URL rules | https redirect ${p.rules.https === null ? 'unknown' : p.rules.https ? 'on' : 'off'} · ${p.rules.www} · trailing slash ${p.rules.trailingSlash} · unknown URLs → ${p.rules.notFound} |`);
  L.push(`| Structured data | ${p.schemaTypes.join(', ') || 'none'} (reproduced exactly) |`);
  if (p.searchConsole) L.push(`| Search Console | ${p.searchConsole.urls} URLs known to Google · ${p.searchConsole.notInBaseline.length} not on the site today |`);
  L.push('');

  L.push('## What the new site will reproduce exactly', '');
  L.push('- Every live URL at the same address, with its title, meta description, canonical, robots, Open Graph, Twitter card, hreflang and JSON-LD.');
  L.push('- Every redirect above, as a single 301 (chains collapsed).');
  L.push('- Sitemaps under their current file names, robots.txt, feeds, and a real 404 for unknown URLs.', '');

  L.push('## Decisions: preserve or fix', '', 'Default is **preserve** (no ranking risk). Choose **fix** only where you want the migration to improve something; every fix is recorded with a reason so verification knows it was intended.', '');
  if (!p.issues.length) L.push('No issues found on the frozen pages.', '');
  else {
    L.push('| | Issue | Pages | Choice |', '|---|---|---|---|');
    for (const i of p.issues) L.push(`| ${SEV[i.severity]} | **${i.title}** \`${i.id}\` | ${i.paths.length}: ${i.paths.slice(0, 4).map((x) => `\`${x}\``).join(', ')}${i.paths.length > 4 ? ' …' : ''} | ${i.choice} |`);
    L.push('');
  }
  if (p.searchConsole?.notInBaseline.length) {
    L.push('### URLs Google knows that the site no longer lists', '', '| URL | Clicks |', '|---|---|');
    for (const g of p.searchConsole.notInBaseline.slice(0, 25)) L.push(`| \`${g.path}\` | ${g.clicks} |`);
    L.push('');
  }
  if (p.redirects.length) {
    L.push('## Redirects', '', '| From | To | Source |', '|---|---|---|');
    for (const r of p.redirects.slice(0, 60)) L.push(`| \`${r.from}\` | \`${r.to}\` | ${r.source} |`);
    if (p.redirects.length > 60) L.push(`| … ${p.redirects.length - 60} more in seo.json | | |`);
    L.push('');
  }
  L.push('## Next step', '', '- **Stop here:** the freeze is saved in `.atria/<host>/baseline/` and `seo.json`.', '- **Continue:** the look step rebuilds templates; SEO fields are applied from this freeze automatically.');
  return L.join('\n') + '\n';
}
