// Feature detection over a sample of rendered pages. Each rule says what it
// looks for, what it becomes after migration, how much work that is, which
// skill handles it, and what the owner must provide (readiness items).
// Rules are data so new plugins/builders are one entry, not new code.

export type Effort = 'none' | 'S' | 'M' | 'L' | 'XL';
export type Category =
  | 'builder'
  | 'forms'
  | 'newsletter'
  | 'popups'
  | 'search'
  | 'sliders'
  | 'galleries'
  | 'embeds'
  | 'maps'
  | 'comments'
  | 'consent'
  | 'tracking'
  | 'chat'
  | 'booking'
  | 'commerce'
  | 'membership'
  | 'multilingual'
  | 'seo'
  | 'redirects'
  | 'animation'
  | 'fonts'
  | 'social'
  | 'performance'
  | 'security';

export type Rule = {
  id: string;
  name: string;
  category: Category;
  html?: RegExp; // matched against page HTML
  plugin?: RegExp; // matched against /wp-content/plugins/<slug>/
  ns?: RegExp; // matched against REST namespaces
  becomes: string; // what it turns into on Astro + Cloudflare
  effort: Effort;
  skill: string; // the Atria skill that handles it
  needs?: string[]; // readiness item ids
  blocker?: boolean; // out of scope for the current milestone
};

export const RULES: Rule[] = [
  // ---- builders (decide the extraction playbook) ----
  { id: 'elementor', name: 'Elementor', category: 'builder', html: /elementor-(?:element|widget|section|kit)/, plugin: /^elementor/, ns: /^elementor/, becomes: 'Sections rebuilt as Astro components from Elementor JSON / rendered DOM', effort: 'M', skill: '/atria:extract (elementor playbook)', needs: ['wp-access'] },
  { id: 'wpbakery', name: 'WPBakery', category: 'builder', html: /vc_row|wpb_wrapper|vc_column/, plugin: /js_composer/, becomes: 'Rows/columns rebuilt as components; content taken from rendered pages (REST returns raw shortcodes)', effort: 'M', skill: '/atria:extract (wpbakery playbook)' },
  { id: 'divi', name: 'Divi', category: 'builder', html: /et_pb_|\/themes\/Divi\//, becomes: 'Divi modules rebuilt as components from rendered pages', effort: 'M', skill: '/atria:extract (divi playbook)' },
  { id: 'bricks', name: 'Bricks', category: 'builder', html: /brxe-|\/themes\/bricks\//, becomes: 'Bricks elements rebuilt as components', effort: 'M', skill: '/atria:extract (bricks playbook)' },
  { id: 'beaver', name: 'Beaver Builder', category: 'builder', html: /fl-builder|fl-row/, becomes: 'Rows/modules rebuilt as components', effort: 'M', skill: '/atria:extract (generic builder playbook)' },
  { id: 'oxygen', name: 'Oxygen', category: 'builder', html: /class="[^"]*\bct-section\b|class="[^"]*\boxy-[a-z]/, becomes: 'Sections rebuilt as components', effort: 'M', skill: '/atria:extract (generic builder playbook)' },
  { id: 'avada', name: 'Avada Fusion', category: 'builder', html: /fusion-builder|fusion-layout|\/themes\/Avada\//, becomes: 'Fusion containers rebuilt as components', effort: 'M', skill: '/atria:extract (generic builder playbook)' },
  { id: 'gutenberg', name: 'Block editor (Gutenberg)', category: 'builder', html: /class="[^"]*wp-block-(?!library)/, becomes: 'Blocks mapped to Markdown + Astro components (cleanest case)', effort: 'S', skill: '/atria:extract (blocks playbook)' },

  // ---- forms ----
  { id: 'cf7', name: 'Contact Form 7', category: 'forms', html: /wpcf7/, plugin: /^contact-form-7/, ns: /^contact-form-7/, becomes: 'Form component posting to a Cloudflare Worker (Turnstile + email delivery)', effort: 'S', skill: '/atria:features', needs: ['form-destination', 'email-service', 'turnstile'] },
  { id: 'gravity', name: 'Gravity Forms', category: 'forms', html: /gform_wrapper/, plugin: /gravityforms/, ns: /^gf\//, becomes: 'Form component + Worker; conditional logic re-implemented', effort: 'M', skill: '/atria:features', needs: ['form-destination', 'email-service', 'turnstile'] },
  { id: 'wpforms', name: 'WPForms', category: 'forms', html: /wpforms-form/, plugin: /^wpforms/, becomes: 'Form component + Worker', effort: 'S', skill: '/atria:features', needs: ['form-destination', 'email-service', 'turnstile'] },
  { id: 'ninja', name: 'Ninja Forms', category: 'forms', html: /nf-form-cont/, plugin: /ninja-forms/, becomes: 'Form component + Worker', effort: 'S', skill: '/atria:features', needs: ['form-destination', 'email-service', 'turnstile'] },
  { id: 'fluentforms', name: 'Fluent Forms', category: 'forms', html: /fluentform/, plugin: /fluentform/, becomes: 'Form component + Worker', effort: 'S', skill: '/atria:features', needs: ['form-destination', 'email-service', 'turnstile'] },
  { id: 'elementor-forms', name: 'Elementor Forms', category: 'forms', html: /elementor-form/, becomes: 'Form component + Worker', effort: 'S', skill: '/atria:features', needs: ['form-destination', 'email-service', 'turnstile'] },
  { id: 'hubspot-forms', name: 'HubSpot forms', category: 'forms', html: /hsforms|js\.hsforms\.net/, becomes: 'HubSpot embed kept as-is (posts to HubSpot)', effort: 'S', skill: '/atria:features', needs: ['provider-access'] },

  // ---- newsletter ----
  { id: 'kit', name: 'Kit (ConvertKit)', category: 'newsletter', html: /formkit-form|convertkit|app\.kit\.com|f\.convertkit\.com/, becomes: 'Kit form embed kept (submits straight to Kit)', effort: 'S', skill: '/atria:features', needs: ['newsletter-provider'] },
  { id: 'mailchimp', name: 'Mailchimp', category: 'newsletter', html: /list-manage\.com|mc4wp|mailchimp/, plugin: /mailchimp|mc4wp/, becomes: 'Mailchimp embed kept (submits to Mailchimp)', effort: 'S', skill: '/atria:features', needs: ['newsletter-provider'] },
  { id: 'mailpoet', name: 'MailPoet', category: 'newsletter', html: /mailpoet/, plugin: /mailpoet/, becomes: 'MailPoet lives inside WordPress: subscribers must move to an external provider', effort: 'M', skill: '/atria:features', needs: ['newsletter-provider', 'subscriber-export'] },
  { id: 'beehiiv', name: 'beehiiv', category: 'newsletter', html: /beehiiv/, becomes: 'beehiiv embed kept', effort: 'S', skill: '/atria:features', needs: ['newsletter-provider'] },
  { id: 'substack', name: 'Substack embed', category: 'newsletter', html: /substack\.com\/embed/, becomes: 'Substack embed kept', effort: 'S', skill: '/atria:features' },

  // ---- popups ----
  { id: 'elementor-popup', name: 'Elementor Popup', category: 'popups', html: /elementor-popup|elementor-location-popup/, becomes: 'Popup component (dialog) with the same triggers', effort: 'S', skill: '/atria:features', needs: ['popup-rules'] },
  { id: 'popup-maker', name: 'Popup Maker', category: 'popups', html: /pum-overlay|popmake/, plugin: /popup-maker/, becomes: 'Popup component with the same triggers', effort: 'S', skill: '/atria:features', needs: ['popup-rules'] },
  { id: 'optinmonster', name: 'OptinMonster', category: 'popups', html: /optinmonster|omappapi/, becomes: 'OptinMonster script kept (hosted service)', effort: 'S', skill: '/atria:features', needs: ['popup-rules'] },
  { id: 'kit-popup', name: 'Kit popup / slide-in', category: 'popups', html: /data-format="(?:modal|slide in|sticky bar)"|seva-form[^"]*formkit-form|formkit-modal/, becomes: 'Kit popup script kept, or rebuilt as a dialog posting to Kit', effort: 'S', skill: '/atria:features', needs: ['popup-rules', 'newsletter-provider'] },
  { id: 'hustle', name: 'Hustle', category: 'popups', html: /hustle-ui|hustle_module/, plugin: /hustle/, becomes: 'Popup component', effort: 'S', skill: '/atria:features', needs: ['popup-rules'] },
  { id: 'bloom', name: 'Bloom', category: 'popups', html: /et_bloom/, becomes: 'Popup component', effort: 'S', skill: '/atria:features', needs: ['popup-rules'] },

  // ---- search ----
  { id: 'wp-search', name: 'Site search', category: 'search', html: /<form[^>]*role="search"|name="s"[^>]*type="search"|type="search"[^>]*name="s"|class="[^"]*search-form/, becomes: 'Pagefind static search index', effort: 'S', skill: '/atria:features' },
  { id: 'searchwp', name: 'SearchWP / Relevanssi', category: 'search', plugin: /searchwp|relevanssi/, becomes: 'Pagefind static search index (custom weighting reviewed)', effort: 'S', skill: '/atria:features' },

  // ---- sliders / galleries / embeds / maps ----
  { id: 'revslider', name: 'Slider Revolution', category: 'sliders', html: /rev_slider|revslider|rs-module/, plugin: /revslider/, becomes: 'CSS scroll-snap carousel; complex animations simplified', effort: 'M', skill: '/atria:look' },
  { id: 'smart-slider', name: 'Smart Slider / LayerSlider', category: 'sliders', html: /n2-section-smartslider|ls-container/, plugin: /smart-slider|layerslider/, becomes: 'CSS scroll-snap carousel', effort: 'M', skill: '/atria:look' },
  { id: 'carousel', name: 'Carousel (Swiper/Slick/Owl)', category: 'sliders', html: /swiper-container|swiper-wrapper|slick-slider|owl-carousel/, becomes: 'Lightweight carousel component', effort: 'S', skill: '/atria:look' },
  { id: 'gallery', name: 'Galleries / lightbox', category: 'galleries', html: /wp-block-gallery|gallery-item|envira|ngg-gallery|foogallery|fancybox|lightbox/, becomes: 'Astro image grid + accessible lightbox', effort: 'S', skill: '/atria:look' },
  { id: 'youtube', name: 'YouTube / Vimeo embeds', category: 'embeds', html: /youtube(?:-nocookie)?\.com\/embed|player\.vimeo\.com/, becomes: 'Lazy-loaded video embed component', effort: 'S', skill: '/atria:extract' },
  { id: 'social-embed', name: 'Social embeds (X, Instagram, LinkedIn)', category: 'embeds', html: /twitter-tweet|instagram-media|platform\.linkedin\.com/, becomes: 'Embed kept or replaced with static card', effort: 'S', skill: '/atria:extract' },
  { id: 'maps', name: 'Google Maps', category: 'maps', html: /maps\.google\.|google\.com\/maps\/embed|maps\.googleapis\.com/, becomes: 'Lazy map embed', effort: 'S', skill: '/atria:features' },

  // ---- comments / social ----
  { id: 'wp-comments', name: 'WordPress comments', category: 'comments', html: /id="comments"|comment-respond|commentform/, becomes: 'Existing comments exported as static text; new comments via Giscus or switched off', effort: 'M', skill: '/atria:features', needs: ['comments-decision'] },
  { id: 'disqus', name: 'Disqus', category: 'comments', html: /disqus/, becomes: 'Disqus embed kept', effort: 'S', skill: '/atria:features' },
  { id: 'share', name: 'Social share buttons', category: 'social', html: /sharedaddy|addtoany|sharethis|social-share|share-buttons/, becomes: 'Static share links (no third-party script)', effort: 'S', skill: '/atria:look' },

  // ---- consent / tracking / chat / booking ----
  { id: 'consent', name: 'Cookie consent banner', category: 'consent', html: /cookieyes|complianz|cookie-law-info|cookie-notice|gdpr-privacy|uncode-privacy|borlabs|iubenda|onetrust|cookiebot/i, becomes: 'Lightweight consent banner (only needed if trackers remain)', effort: 'S', skill: '/atria:features', needs: ['consent-decision'] },
  { id: 'ga4', name: 'Google Analytics 4', category: 'tracking', html: /gtag\/js\?id=G-|['"]G-[A-Z0-9]{6,12}['"]/, becomes: 'Same GA4 tag, behind consent if required', effort: 'none', skill: '/atria:features', needs: ['analytics-ids'] },
  { id: 'gtm', name: 'Google Tag Manager', category: 'tracking', html: /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,10}/, becomes: 'Same GTM container', effort: 'none', skill: '/atria:features', needs: ['analytics-ids'] },
  { id: 'meta-pixel', name: 'Meta Pixel', category: 'tracking', html: /connect\.facebook\.net\/[^"']+\/fbevents/, becomes: 'Same pixel, behind consent', effort: 'none', skill: '/atria:features', needs: ['analytics-ids'] },
  { id: 'hotjar', name: 'Hotjar / Clarity', category: 'tracking', html: /static\.hotjar\.com|clarity\.ms/, becomes: 'Same script, behind consent', effort: 'none', skill: '/atria:features', needs: ['analytics-ids'] },
  { id: 'cf-analytics', name: 'Cloudflare Web Analytics', category: 'tracking', html: /static\.cloudflareinsights\.com/, becomes: 'Built into Cloudflare (no script needed)', effort: 'none', skill: '/atria:deploy' },
  { id: 'chat', name: 'Chat widget', category: 'chat', html: /intercom|tawk\.to|crisp\.chat|livechatinc|drift\.com|tidio|wa\.me\/|api\.whatsapp\.com/, becomes: 'Same widget script', effort: 'S', skill: '/atria:features' },
  { id: 'booking', name: 'Booking (Calendly, Acuity…)', category: 'booking', html: /calendly\.com|acuityscheduling|youcanbook|bookly/, becomes: 'Calendly/Acuity embed kept; WordPress booking plugins need a hosted service', effort: 'M', skill: '/atria:features' },

  // ---- out of M1 scope ----
  { id: 'woocommerce', name: 'WooCommerce', category: 'commerce', html: /class="[^"]*\bwoocommerce\b|\/plugins\/woocommerce\/|wc-block-|add_to_cart/, plugin: /^woocommerce/, ns: /^wc\//, becomes: 'Online store: M3 (EmDash + DashCommerce, headless Woo or Shopify)', effort: 'XL', skill: '/atria:commerce (M3)', blocker: true },
  { id: 'edd', name: 'Easy Digital Downloads', category: 'commerce', html: /edd-/, ns: /^edd/, becomes: 'Digital store: M3', effort: 'XL', skill: '/atria:commerce (M3)', blocker: true },
  { id: 'membership', name: 'Membership / LMS / community', category: 'membership', html: /\/plugins\/(memberpress|sfwd-lms|learndash|lifterlms|buddypress|bbpress|paid-memberships-pro|tutor)\/|class="[^"]*\b(mepr-|learndash-|llms-|bbp-|buddypress-wrap|pmpro_)/, ns: /^(ldlms|llms|buddypress)/, becomes: 'Application rewrite, not a migration (human-assisted only)', effort: 'XL', skill: 'none', blocker: true },
  { id: 'wpml', name: 'WPML / Polylang / TranslatePress', category: 'multilingual', html: /\/plugins\/(sitepress-multilingual-cms|polylang|translatepress-multilingual|weglot)\/|class="[^"]*\b(wpml-ls|pll-|trp-language-switcher)|cdn\.weglot\.com/, ns: /^pll/, becomes: 'Astro i18n routes with identical per-language URLs and hreflang', effort: 'L', skill: '/atria:seo' },

  // ---- SEO / redirects / animation / fonts / perf / security ----
  { id: 'yoast', name: 'Yoast SEO', category: 'seo', html: /yoast-schema-graph|optimized with the Yoast/, ns: /^yoast/, becomes: 'Titles, descriptions, canonicals, schema and sitemaps reproduced exactly', effort: 'S', skill: '/atria:seo' },
  { id: 'rankmath', name: 'Rank Math', category: 'seo', html: /rank-math|Rank Math/, ns: /^rankmath/, becomes: 'Titles, descriptions, canonicals, schema and sitemaps reproduced exactly', effort: 'S', skill: '/atria:seo' },
  { id: 'aioseo', name: 'All in One SEO', category: 'seo', html: /aioseo/i, ns: /^aioseo/, becomes: 'SEO fields and schema reproduced exactly', effort: 'S', skill: '/atria:seo' },
  { id: 'redirection', name: 'Redirect plugin', category: 'redirects', plugin: /^redirection$|safe-redirect|301-redirects/, ns: /^redirection/, becomes: 'Cloudflare _redirects / Bulk Redirects', effort: 'S', skill: '/atria:seo', needs: ['redirect-export'] },
  { id: 'animations', name: 'Scroll / entrance animations', category: 'animation', html: /data-aos=|animate__|wow\.js|elementor-invisible|animate_when_almost_visible|uncode-animation|gsap/, becomes: 'CSS/IntersectionObserver reveals (respecting reduced motion)', effort: 'S', skill: '/atria:look' },
  { id: 'google-fonts', name: 'Google Fonts', category: 'fonts', html: /fonts\.googleapis\.com/, becomes: 'Self-hosted fonts (faster, no third-party request)', effort: 'none', skill: '/atria:look' },
  { id: 'icon-fonts', name: 'Icon fonts', category: 'fonts', html: /font-awesome|fontawesome|dashicons|uncodeicon|eicons|et-icons/, becomes: 'Inline SVG icons', effort: 'S', skill: '/atria:look' },
  { id: 'cache-plugin', name: 'Caching / optimisation plugin', category: 'performance', html: /litespeed|wp-rocket|w3-total-cache|autoptimize|perfmatters|wp-optimize/, ns: /^litespeed/, becomes: 'Not needed (static site on Cloudflare)', effort: 'none', skill: 'none' },
  { id: 'security', name: 'Security plugin', category: 'security', html: /wordfence|sucuri|ithemes-security|solid-security/, ns: /^wordfence/, becomes: 'Not needed (no PHP, no database to attack)', effort: 'none', skill: 'none' },
];

export type Detected = {
  id: string;
  name: string;
  category: Category;
  becomes: string;
  effort: Effort;
  skill: string;
  needs: string[];
  blocker: boolean;
  pages: string[]; // sampled pages where it was seen ('site' = plugin/REST signal only)
};

/**
 * Markup only: tags, attributes, scripts and styles, with visible text removed.
 * An article that mentions "WooCommerce" or "bbPress" must not count as using it.
 */
export function markupOnly(html: string): string {
  const keep: string[] = [];
  // Scripts and styles are swapped for placeholder *tags* (text placeholders
  // would be removed with the visible text) and restored afterwards.
  const stripped = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, (m) => {
    keep.push(m);
    return `<atria-keep data-i="${keep.length - 1}"></atria-keep>`;
  });
  return stripped.replace(/>[^<]+</g, '><').replace(/<atria-keep data-i="(\d+)"><\/atria-keep>/g, (_, i) => keep[Number(i)]);
}

export function detectFeatures(pages: { path: string; html: string }[], plugins: string[], namespaces: string[]): Detected[] {
  const out: Detected[] = [];
  const markup = pages.map((p) => ({ path: p.path, html: markupOnly(p.html) }));
  for (const r of RULES) {
    // Builders must dominate the markup (3+ hits): a leftover class from a
    // past theme doesn't make a site Divi. Other features need one hit.
    const min = r.category === 'builder' ? 3 : 1;
    const hits = (h: string) => (r.html ? (h.match(new RegExp(r.html.source, r.html.flags.includes('g') ? r.html.flags : r.html.flags + 'g')) ?? []).length : 0);
    const seen = markup.filter((p) => hits(p.html) >= min).map((p) => p.path);
    const viaPlugin = r.plugin ? plugins.some((p) => r.plugin!.test(p)) : false;
    const viaNs = r.ns ? namespaces.some((n) => r.ns!.test(n)) : false;
    if (!seen.length && !viaPlugin && !viaNs) continue;
    out.push({ id: r.id, name: r.name, category: r.category, becomes: r.becomes, effort: r.effort, skill: r.skill, needs: r.needs ?? [], blocker: Boolean(r.blocker), pages: seen.length ? seen : ['site'] });
  }
  // A theme's own builder fork (Uncode, Avada…) reports alongside its builder; keep both.
  return out;
}

/** Theme type decides the extraction playbook when no page builder is present. */
export function themeType(html: string): 'block' | 'classic' {
  return /class="[^"]*wp-site-blocks/.test(html) ? 'block' : 'classic';
}
