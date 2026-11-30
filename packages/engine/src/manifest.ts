// The migration manifest is the contract between every Atria step:
// audit → extract → baseline → build → verify. Each step reads what the
// previous one wrote and adds its own section. Bump MANIFEST_VERSION on any
// breaking change to these shapes.
import { z } from 'zod';

export const MANIFEST_VERSION = 1;

export const DetectedTech = z.object({
  wordpress: z.boolean(),
  version: z.string().nullable(),
  theme: z.string().nullable(),
  plugins: z.array(z.string()),
  builders: z.array(z.string()),
  seoPlugin: z.string().nullable(),
  forms: z.array(z.string()),
  commerce: z.array(z.string()),
  multilingual: z.array(z.string()),
  membership: z.array(z.string()),
  analytics: z.array(z.string()),
  restApi: z.boolean(),
  restNamespaces: z.array(z.string()),
  cdn: z.string().nullable(),
});
export type DetectedTech = z.infer<typeof DetectedTech>;

export const InventoryUrl = z.object({
  url: z.string(),
  path: z.string(),
  type: z.string(), // page | post | <custom post type> | category | tag | author | archive | other
  lastmod: z.string().nullable(),
  images: z.array(z.string()),
  source: z.string(), // sitemap name, "rest", "crawl" or "extra"
});
export type InventoryUrl = z.infer<typeof InventoryUrl>;

export const Finding = z.object({
  severity: z.enum(['info', 'warn', 'high', 'block']),
  area: z.string(),
  message: z.string(),
});
export type Finding = z.infer<typeof Finding>;

export const Milestone = z.enum(['M1', 'M2', 'M3', 'refer']);

export const Audit = z.object({
  origin: z.string(),
  auditedAt: z.string(),
  tech: DetectedTech,
  inventory: z.array(InventoryUrl),
  counts: z.record(z.string(), z.number()),
  sitemaps: z.array(z.string()),
  robots: z.object({ found: z.boolean(), disallowAll: z.boolean(), sitemaps: z.array(z.string()) }),
  complexity: z.object({ score: z.number(), level: z.enum(['low', 'medium', 'high', 'refer']), reasons: z.array(z.string()) }),
  milestone: Milestone,
  waitlist: z.array(z.enum(['content-M2', 'commerce-M3'])),
  replacements: z.array(z.object({ feature: z.string(), detected: z.string(), replacement: z.string() })),
  findings: z.array(Finding),
  estimate: z.object({ tier: z.string(), hoursLow: z.number(), hoursHigh: z.number(), priceLow: z.number(), priceHigh: z.number(), currency: z.string() }),
  // v1 audit engine (sample-based):
  sample: z.array(z.object({ path: z.string(), type: z.string(), status: z.number(), builders: z.array(z.string()) })).default([]),
  themeType: z.enum(['block', 'classic']).default('classic'),
  extractPlaybook: z.string().default('classic theme'),
  features: z
    .array(
      z.object({ id: z.string(), name: z.string(), category: z.string(), becomes: z.string(), effort: z.string(), skill: z.string(), needs: z.array(z.string()), blocker: z.boolean(), pages: z.array(z.string()) }),
    )
    .default([]),
  host: z.record(z.string(), z.unknown()).default({}),
  seo: z.record(z.string(), z.unknown()).default({}),
  readiness: z.array(z.object({ id: z.string(), label: z.string(), status: z.string(), why: z.string(), ask: z.string(), detected: z.string().optional() })).default([]),
  plan: z
    .array(z.object({ n: z.number(), skill: z.string(), title: z.string(), applies: z.boolean(), does: z.string(), needs: z.array(z.string()), effort: z.string(), choice: z.array(z.string()).optional() }))
    .default([]),
});
export type Audit = z.infer<typeof Audit>;

export const FormField = z.object({ name: z.string(), type: z.string(), label: z.string().nullable(), required: z.boolean(), options: z.array(z.string()) });
export const FormDef = z.object({
  id: z.string(),
  plugin: z.string(),
  action: z.string().nullable(),
  method: z.string(),
  hidden: z.array(z.object({ name: z.string(), value: z.string() })),
  // "site": shown on every page (footer, popup); "content": inside a page.
  placement: z.enum(['site', 'content']),
  foundOn: z.array(z.string()),
  fields: z.array(FormField),
  submitLabel: z.string().nullable(),
});
export type FormDef = z.infer<typeof FormDef>;

export const SeoFields = z.object({
  title: z.string().nullable(),
  description: z.string().nullable(),
  robots: z.string().nullable(),
  canonical: z.string().nullable(),
  og: z.record(z.string(), z.string()),
  twitter: z.record(z.string(), z.string()),
  hreflang: z.array(z.object({ lang: z.string(), href: z.string() })),
  schemaTypes: z.array(z.string()),
  jsonLd: z.array(z.unknown()),
});
export type SeoFields = z.infer<typeof SeoFields>;

export const ContentEntry = z.object({
  id: z.string(),
  type: z.string(),
  slug: z.string(),
  path: z.string(),
  url: z.string(),
  title: z.string(),
  date: z.string().nullable(),
  modified: z.string().nullable(),
  author: z.string().nullable(),
  excerpt: z.string().nullable(),
  terms: z.record(z.string(), z.array(z.string())),
  featuredImage: z.string().nullable(),
  template: z.string().nullable(),
  parent: z.string().nullable(),
  order: z.number().nullable(),
  prev: z.string().nullable(), // rel=prev link on the old page (older entry)
  next: z.string().nullable(),
  html: z.string(), // cleaned content HTML
  markdown: z.string(),
  builder: z.string().nullable(), // page builder that produced the HTML, if any
  playbook: z.string().default('classic'), // extraction playbook used for this page
  layout: z
    .array(z.object({ index: z.number(), role: z.string(), heading: z.string().nullable(), columns: z.number(), widgets: z.array(z.object({ type: z.string(), count: z.number() })), images: z.number(), buttons: z.number(), words: z.number(), background: z.boolean(), html: z.string().default(''), cols: z.array(z.string()).default([]), bgImage: z.string().nullable().default(null), spans: z.array(z.number()).default([]) }))
    .default([]),
  status: z.string().default('publish'),
  seo: SeoFields,
  source: z.enum(['rest', 'scrape', 'wxr']),
});
export type ContentEntry = z.infer<typeof ContentEntry>;

export const MediaItem = z.object({ url: z.string(), path: z.string(), alt: z.string().nullable(), mime: z.string().nullable(), width: z.number().nullable(), height: z.number().nullable(), sizes: z.array(z.string()) });
export type MediaItem = z.infer<typeof MediaItem>;

export const MenuItem: z.ZodType<{ label: string; href: string; children: { label: string; href: string; children: unknown[] }[] }> = z.lazy(() =>
  z.object({ label: z.string(), href: z.string(), children: z.array(MenuItem) }),
) as never;

export const Extraction = z.object({
  extractedAt: z.string(),
  method: z.enum(['rest', 'scrape', 'wxr', 'mixed']),
  site: z.object({ name: z.string().nullable(), tagline: z.string().nullable(), language: z.string().nullable(), favicon: z.string().nullable(), logo: z.string().nullable() }),
  entries: z.array(ContentEntry),
  media: z.array(MediaItem),
  menus: z.record(z.string(), z.array(MenuItem)),
  forms: z.array(FormDef),
  brand: z.object({ colors: z.array(z.string()), fonts: z.array(z.string()) }),
  warnings: z.array(z.string()),
  scope: z.object({ only: z.array(z.string()).nullable(), limit: z.number().nullable(), total: z.number() }).default({ only: null, limit: null, total: 0 }),
  popups: z
    .array(
      z.object({
        id: z.string(), provider: z.string(), format: z.string(), heading: z.string().nullable(), text: z.string().nullable(), formAction: z.string().nullable(),
        triggers: z.array(z.object({ type: z.string(), seconds: z.number().optional(), percent: z.number().optional(), selector: z.string().optional() })),
        showEveryDays: z.number().nullable(), devices: z.string().nullable(), embedScript: z.string().nullable(), foundOn: z.array(z.string()),
      }),
    )
    .default([]),
  wxr: z.record(z.string(), z.unknown()).nullable().default(null),
});
export type Extraction = z.infer<typeof Extraction>;

export const Manifest = z.object({
  version: z.literal(MANIFEST_VERSION),
  origin: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  audit: Audit.optional(),
  extraction: Extraction.optional(),
  // Items the customer chose to provide later during intake. They stay
  // visible in every report until resolved.
  parked: z.array(z.object({ item: z.string(), default: z.string(), id: z.string().optional(), note: z.string().optional(), neededBy: z.array(z.string()).optional() })),
  // The readiness checklist merged with the owner's answers (readiness.json),
  // refreshed by every command so later steps see what is parked.
  readiness: z
    .object({
      updatedAt: z.string().nullable(),
      walked: z.boolean(),
      items: z.array(z.object({ id: z.string(), label: z.string(), auditStatus: z.string(), status: z.string(), answer: z.string().nullable(), note: z.string().nullable() })),
    })
    .optional(),
  // The owner confirmed they own the site and asked Atria to read it despite
  // a robots.txt that blocks crawlers (e.g. a site hidden while in progress).
  crawl: z.object({ ignoreRobots: z.boolean(), at: z.string() }).optional(),
});
export type Manifest = z.infer<typeof Manifest>;
