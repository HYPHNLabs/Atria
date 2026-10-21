// Detects what a site is built with from its homepage HTML, response headers
// and REST namespaces. Each rule names the evidence it needs so a detection
// can be explained in the audit report.
import type { DetectedTech } from '../manifest.ts';

type Rule = { name: string; html?: RegExp; ns?: RegExp };

const BUILDERS: Rule[] = [
  { name: 'Elementor', html: /elementor-(?:element|widget|section)|\/plugins\/elementor\//, ns: /^elementor/ },
  { name: 'WPBakery', html: /vc_row|wpb_wrapper|js_composer|vc_column/ },
  { name: 'Divi', html: /et_pb_|\/themes\/Divi\// },
  { name: 'Bricks', html: /brxe-|\/themes\/bricks\// },
  { name: 'Beaver Builder', html: /fl-builder|fl-row/ },
  { name: 'Oxygen', html: /ct-section|oxy-/ },
  { name: 'Avada Fusion', html: /fusion-builder|fusion-layout|\/themes\/Avada\// },
  { name: 'Uncode', html: /\/themes\/uncode\// }, // ships its own WPBakery fork
  { name: 'Gutenberg', html: /wp-block-(?!library)/ },
];
const SEO: Rule[] = [
  { name: 'Yoast SEO', html: /yoast-schema-graph|This site is optimized with the Yoast/, ns: /^yoast/ },
  { name: 'Rank Math', html: /rank-math|Rank Math/, ns: /^rankmath/ },
  { name: 'All in One SEO', html: /aioseo/i, ns: /^aioseo/ },
  { name: 'SEOPress', html: /seopress/i, ns: /^seopress/ },
];
const FORMS: Rule[] = [
  { name: 'Contact Form 7', html: /wpcf7|contact-form-7/, ns: /^contact-form-7/ },
  { name: 'Gravity Forms', html: /gform_wrapper|gravityforms/, ns: /^gf\// },
  { name: 'WPForms', html: /wpforms-form|wpforms/, ns: /^wpforms/ },
  { name: 'Ninja Forms', html: /nf-form-cont|ninja-forms/ },
  { name: 'Fluent Forms', html: /fluentform/, ns: /^fluentform/ },
  { name: 'Elementor Forms', html: /elementor-form/ },
  { name: 'Formidable', html: /frm_forms|formidable/ },
];
const COMMERCE: Rule[] = [
  { name: 'WooCommerce', html: /woocommerce/, ns: /^wc\// },
  { name: 'Easy Digital Downloads', html: /edd-/, ns: /^edd/ },
];
const MULTILINGUAL: Rule[] = [
  { name: 'WPML', html: /wpml|sitepress-multilingual/ },
  { name: 'Polylang', html: /polylang|pll_/, ns: /^pll/ },
  { name: 'TranslatePress', html: /trp-|translatepress/ },
  { name: 'Weglot', html: /weglot/ },
];
const MEMBERSHIP: Rule[] = [
  { name: 'MemberPress', html: /memberpress|mepr-/ },
  { name: 'LearnDash', html: /learndash/, ns: /^ldlms/ },
  { name: 'LifterLMS', html: /lifterlms/, ns: /^llms/ },
  { name: 'BuddyPress', html: /buddypress/, ns: /^buddypress/ },
  { name: 'bbPress', html: /bbpress/ },
  { name: 'Paid Memberships Pro', html: /pmpro/ },
];

const hits = (rules: Rule[], html: string, ns: string[]) =>
  rules.filter((r) => (r.html && r.html.test(html)) || (r.ns && ns.some((n) => r.ns!.test(n)))).map((r) => r.name);

export function fingerprint(html: string, headers: Record<string, string>, restNamespaces: string[], restReachable: boolean): DetectedTech {
  const generator = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']WordPress\s*([\d.]+)?/i);
  const theme = html.match(/\/wp-content\/themes\/([a-z0-9_-]+)\//i)?.[1] ?? null;
  const plugins = [...new Set([...html.matchAll(/\/wp-content\/plugins\/([a-z0-9_-]+)\//gi)].map((m) => m[1].toLowerCase()))].sort();
  const wordpress = Boolean(generator || theme || plugins.length || /wp-content|wp-includes|wp-json/.test(html) || restNamespaces.includes('wp/v2'));
  const analytics = [
    ...new Set([
      ...[...html.matchAll(/\b(G-[A-Z0-9]{6,12})\b/g)].map((m) => `GA4 ${m[1]}`),
      ...[...html.matchAll(/\b(GTM-[A-Z0-9]{4,10})\b/g)].map((m) => `GTM ${m[1]}`),
      ...[...html.matchAll(/\b(UA-\d{4,10}-\d{1,4})\b/g)].map((m) => `Universal Analytics ${m[1]}`),
      ...(/plausible\.io\/js/.test(html) ? ['Plausible'] : []),
      ...(/static\.cloudflareinsights\.com/.test(html) ? ['Cloudflare Web Analytics'] : []),
      ...(/connect\.facebook\.net\/[^"']+\/fbevents/.test(html) ? ['Meta Pixel'] : []),
      ...(/clarity\.ms/.test(html) ? ['Microsoft Clarity'] : []),
    ]),
  ];
  const server = (headers['server'] ?? '').toLowerCase();
  const cdn = headers['cf-ray'] || server.includes('cloudflare') ? 'Cloudflare' : headers['x-served-by']?.includes('cache') ? 'Fastly' : headers['x-amz-cf-id'] ? 'CloudFront' : null;

  return {
    wordpress,
    version: generator?.[1] ?? null,
    theme,
    plugins,
    builders: hits(BUILDERS, html, restNamespaces),
    seoPlugin: hits(SEO, html, restNamespaces)[0] ?? null,
    forms: hits(FORMS, html, restNamespaces),
    commerce: hits(COMMERCE, html, restNamespaces),
    multilingual: hits(MULTILINGUAL, html, restNamespaces),
    membership: hits(MEMBERSHIP, html, restNamespaces),
    analytics,
    restApi: restReachable,
    restNamespaces,
    cdn,
  };
}
