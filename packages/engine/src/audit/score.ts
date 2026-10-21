// Turns what the audit found into a complexity level, the milestone that can
// serve the site, the features that need replacing and a rough estimate.
// The numbers are hypotheses from the PRD (§4 pricing, §2.3 economics) and
// should be recalibrated as real migrations are logged.
import type { Audit, DetectedTech, Finding } from '../manifest.ts';

const HARD_BUILDERS = ['Elementor', 'WPBakery', 'Divi', 'Bricks', 'Beaver Builder', 'Oxygen', 'Avada Fusion', 'Uncode'];
const CONTENT_TYPES = new Set(['post', 'page', 'category', 'tag', 'author', 'other', 'archive', 'attachment', 'media']);

export function scoreAudit(tech: DetectedTech, counts: Record<string, number>, hasSitemap: boolean) {
  const reasons: string[] = [];
  const findings: Finding[] = [];
  let score = 0;

  const pages = counts.page ?? 0;
  const posts = counts.post ?? 0;
  const customTypes = Object.entries(counts).filter(([t, n]) => !CONTENT_TYPES.has(t) && n > 0);
  const customEntries = customTypes.reduce((s, [, n]) => s + n, 0);
  const total = Object.entries(counts).filter(([t]) => t !== 'media').reduce((a, [, b]) => a + b, 0);

  if (!tech.wordpress) findings.push({ severity: 'block', area: 'platform', message: 'No WordPress found on this URL (no wp-content, REST API or WordPress sitemaps). Atria migrates WordPress sites; check the address, or the site may already have moved off WordPress.' });
  if (total > 500) (score += 3), reasons.push(`${total} URLs (large site)`);
  else if (total > 100) (score += 2), reasons.push(`${total} URLs`);
  else if (total > 25) score += 1;

  const hardBuilders = tech.builders.filter((b) => HARD_BUILDERS.includes(b));
  if (hardBuilders.length) {
    score += 2;
    reasons.push(`page builder: ${hardBuilders.join(', ')}`);
    findings.push({ severity: 'warn', area: 'design', message: `Built with ${hardBuilders.join(', ')}. Layouts are rebuilt as components (Refresh); a faithful copy (Lift) needs review.` });
  }
  if (customTypes.length) {
    score += 1;
    reasons.push(`custom content types: ${customTypes.map(([t, n]) => `${t} (${n})`).join(', ')}`);
  }
  if (tech.multilingual.length) {
    score += 2;
    reasons.push(`multilingual: ${tech.multilingual.join(', ')}`);
    findings.push({ severity: 'high', area: 'seo', message: `Multilingual site (${tech.multilingual.join(', ')}): hreflang and per-language URLs must be preserved.` });
  }
  if (!tech.restApi) findings.push({ severity: 'warn', area: 'extraction', message: 'The WordPress REST API is not reachable. Content will be extracted from the rendered pages, which lowers confidence. A WXR export or admin access would help.' });
  if (!hasSitemap) findings.push({ severity: 'warn', area: 'seo', message: 'No XML sitemap was found. The URL inventory comes from crawling links and may be incomplete.' });
  if (!tech.seoPlugin) findings.push({ severity: 'info', area: 'seo', message: 'No SEO plugin detected. Titles and descriptions are likely theme defaults.' });

  const waitlist: Audit['waitlist'] = [];
  let milestone: Audit['milestone'] = 'M1';
  // A blog or custom-type archive makes this a content site (M2 territory).
  // A handful of entries is fine to carry as Markdown in an M1 migration.
  if (posts + customEntries > 20) {
    milestone = 'M2';
    waitlist.push('content-M2');
    findings.push({ severity: 'info', area: 'scope', message: `${posts + customEntries} posts/entries: a content site. Pages can migrate now (M1); full publishing with a CMS arrives in M2.` });
  }
  if (tech.commerce.length) {
    milestone = 'M3';
    waitlist.push('commerce-M3');
    score += 3;
    findings.push({ severity: 'block', area: 'scope', message: `Online store detected (${tech.commerce.join(', ')}). Store migration arrives in M3; joined to the commerce waitlist.` });
  }
  if (tech.membership.length) {
    milestone = 'refer';
    score += 4;
    findings.push({ severity: 'block', area: 'scope', message: `Membership, course or community features (${tech.membership.join(', ')}) are an application rewrite, not a migration. Human-assisted only.` });
  }

  const replacements = [
    ...tech.forms.map((f) => ({ feature: 'Forms', detected: f, replacement: 'Cloudflare Worker + Turnstile + email delivery' })),
    ...(tech.plugins.some((p) => /search|relevanssi|searchwp/.test(p)) || pages + posts > 30 ? [{ feature: 'Search', detected: 'WordPress search', replacement: 'Pagefind (static search index)' }] : []),
    ...(tech.plugins.some((p) => /redirection|safe-redirect/.test(p)) ? [{ feature: 'Redirects', detected: 'redirect plugin', replacement: 'Cloudflare _redirects / Bulk Redirects' }] : []),
    ...(tech.plugins.some((p) => /cookie|gdpr|privacy|complianz/.test(p)) ? [{ feature: 'Cookie consent', detected: tech.plugins.filter((p) => /cookie|gdpr|privacy|complianz/.test(p)).join(', '), replacement: 'Lightweight consent banner (only if trackers remain)' }] : []),
    ...(tech.plugins.some((p) => /slider|revslider|smart-slider|layerslider/.test(p)) ? [{ feature: 'Sliders', detected: 'slider plugin', replacement: 'CSS scroll-snap carousel component' }] : []),
    ...(tech.plugins.some((p) => /gallery|envira|nextgen|foogallery/.test(p)) ? [{ feature: 'Galleries', detected: 'gallery plugin', replacement: 'Astro image grid + lightbox' }] : []),
    ...(tech.plugins.some((p) => /mailchimp|newsletter|mailpoet|convertkit/.test(p)) ? [{ feature: 'Newsletter signup', detected: 'newsletter plugin', replacement: 'Provider embed or Worker proxy' }] : []),
    { feature: 'Sitemap', detected: tech.seoPlugin ?? 'WordPress core', replacement: '@astrojs/sitemap with the same file names' },
  ];

  if (!tech.wordpress) milestone = 'refer';
  const level: Audit['complexity']['level'] = milestone === 'refer' ? 'refer' : score >= 6 ? 'high' : score >= 3 ? 'medium' : 'low';
  // Hours: base by size, multiplied by complexity (CHWEB evidence: ~5–7 h by
  // hand for a brochure site, target 1–2 h automated plus review).
  const base = Math.max(2, Math.ceil(total / 40));
  const mult = { low: 1, medium: 1.6, high: 2.5, refer: 4 }[level];
  const hoursLow = Math.round(base * mult);
  const hoursHigh = Math.round(base * mult * 2);
  const price = { low: [1500, 2000], medium: [2000, 3000], high: [3000, 5000], refer: [0, 0] }[level];

  return {
    complexity: { score, level, reasons },
    milestone,
    waitlist,
    replacements,
    findings,
    estimate: { tier: milestone === 'refer' ? 'Human-assisted (quote on call)' : 'Refresh', hoursLow, hoursHigh, priceLow: price[0], priceHigh: price[1], currency: 'USD' },
  };
}
