// Verify summary for the chat: score, the launch verdict, and every
// unapproved difference grouped by kind with what usually fixes it.
// The full evidence (per-URL table, screenshots) is in the HTML report.
import type { VerifyResult } from '../verify/index.ts';

const LABEL: Record<string, string> = { urls: 'URLs & redirects', seo: 'Titles, meta & canonicals', schema: 'Structured data', links: 'Internal links', images: 'Images & alt text', content: 'Content', site: 'Sitemaps, robots, feeds, 404', visual: 'Visual match' };

// What usually causes each kind of difference, and where to fix it.
const HINT: Record<string, string> = {
  'page-missing': 'No route for this URL. Re-run extract for it (`atria extract <site> --only <path>`), then build.',
  'status-changed': 'Different status than the old site. Check the route, or add a redirect.',
  'url-moved': 'Lands on a different URL. Check trailing slashes and the redirects file.',
  'redirect-target': 'Old redirect now goes elsewhere. Fix `public/_redirects` or the SEO redirect plan.',
  'redirect-hops': 'Extra redirect hops. Point the redirect straight at the final URL.',
  'redirect-status': 'Redirect type changed (301/302). Keep the old status.',
  'gone-now-served': 'A URL that was gone on the old site now serves a page. Usually fine: approve if intended.',
  title: 'Title differs. Check the page’s frontmatter title and the head template.',
  description: 'Meta description differs or is missing. Check frontmatter `description`.',
  canonical: 'Canonical differs. Check the head template.',
  'canonical-host': 'Canonical points at the wrong host. It must use the live domain.',
  robots: 'Meta robots changed (noindex added or removed).',
  'x-robots-tag': 'X-Robots-Tag header changed.',
  h1: 'H1 differs. Check the section/heading component.',
  og: 'Open Graph tags differ. Check the head template.',
  hreflang: 'hreflang alternates differ.',
  lang: 'Page language attribute differs (`site.json` lang).',
  'schema-type-missing': 'Structured data type missing. Add it in the head template.',
  'schema-invalid': 'Structured data does not parse.',
  'link-missing': 'An internal link the old page had is missing.',
  'alt-missing': 'Image lost its alt text.',
  'image-broken': 'Image does not load. Check uploads were downloaded (`atria build` without --no-uploads).',
  'content-changed': 'Page text differs a lot. Compare the content file with the old page.',
  'form-missing': 'A form the old page had is missing. See /atria:features.',
  'heading-missing': 'A heading the old page had is missing.',
  'robots-txt': 'robots.txt missing, or it now blocks Google.',
  'staging-indexable': 'Staging is visible to search engines. Rebuild (`atria build`) and redeploy with `--env staging`.',
  'sitemap-missing': 'A sitemap file the old site had is missing.',
  'sitemap-url-missing': 'URLs missing from a sitemap.',
  'feed-missing': 'RSS feed missing.',
  'soft-404': 'Unknown URLs return 200 instead of 404. Check `not_found_handling` in wrangler.jsonc.',
  'upload-missing': 'An old /wp-content/uploads file is gone. Downloaded uploads keep the old paths.',
  'visual-diff': 'Looks different from the old page. See the screenshot diff in the HTML report.',
};

const short = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s == null ? '∅' : s.length > 80 ? `${s.slice(0, 77)}…` : s;
};

export function verifyMarkdown(r: VerifyResult): string {
  const host = new URL(r.production).host;
  const blocking = r.unapproved.filter((d) => d.severity === 'block');
  const warnings = r.unapproved.filter((d) => d.severity === 'warn');
  const verdict = r.pass && r.score >= 95 ? '✅ **Ready for launch.**' : r.pass ? '🟡 **Nothing blocks launch**, but the score is below 95. Review the warnings.' : `⛔ **Not ready:** ${blocking.length} blocking difference${blocking.length === 1 ? '' : 's'}.`;
  const L: string[] = [`# Verification — ${host}`, '', `Candidate: ${r.candidate}${r.staging ? ' (staging)' : ''} · ${r.rows.length} URLs from the frozen baseline · ${r.verifiedAt.slice(0, 16).replace('T', ' ')} UTC`, ''];
  L.push(`## Migration confidence: ${r.score}/100`, '', verdict, '');
  L.push('| Area | Checks | Score |', '|---|---|---|');
  for (const [k, c] of Object.entries(r.categories)) if (c.checks && c.weight) L.push(`| ${LABEL[k] ?? k} | ${c.checks} | ${Math.round(c.score * 100)}% |`);
  L.push('');

  const group = (title: string, ds: typeof r.unapproved) => {
    if (!ds.length) return;
    L.push(`## ${title}`, '');
    const byKind = new Map<string, typeof ds>();
    for (const d of ds) byKind.set(d.kind, [...(byKind.get(d.kind) ?? []), d]);
    for (const [kind, list] of [...byKind].sort((a, b) => b[1].length - a[1].length)) {
      L.push(`### ${kind} (${list.length})`, '', HINT[kind] ?? '', '');
      L.push('| URL | What | Old | New |', '|---|---|---|---|');
      for (const d of list.slice(0, 8)) L.push(`| \`${d.path}\` | ${d.key} | ${short(d.old)} | ${short(d.new)} |`);
      if (list.length > 8) L.push(`| … | ${list.length - 8} more in the HTML report | | |`);
      L.push('');
    }
  };
  group('Blocking launch', blocking);
  group('Warnings', warnings);
  if (r.approved.length) {
    L.push('## Approved changes', '');
    const byRule = new Map<string, number>();
    for (const a of r.approved) byRule.set(`${a.rule} — ${a.reason}`, (byRule.get(`${a.rule} — ${a.reason}`) ?? 0) + 1);
    for (const [rule, n] of byRule) L.push(`- ${rule} (${n})`);
    L.push('');
  }
  if (r.unusedRules.length) L.push(`Allowlist rules that matched nothing: ${r.unusedRules.join(', ')}`, '');
  if (r.staging) L.push('Staging is hidden from search engines (checked on every page and robots.txt). The live robots.txt is checked again at launch.', '');
  L.push('## Next step', '', r.pass ? '- **Continue:** `/atria:launch` writes your step-by-step go-live guide; you make each change yourself.' : '- Fix or approve each blocking difference, redeploy staging, then run `/atria:verify` again.');
  return L.join('\n') + '\n';
}
