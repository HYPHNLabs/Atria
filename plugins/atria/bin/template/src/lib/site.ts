// Typed access to the data Atria generated for this site.
import siteJson from '../data/site.json';
import headsJson from '../data/heads.json';

export type MenuItem = { label: string; href: string; children: MenuItem[] };
export type FormField = { name: string; type: string; label: string | null; required: boolean; options: string[] };
export type FormDef = { id: string; plugin: string; placement: 'site' | 'content'; action: string | null; method: string; hidden: { name: string; value: string }[]; fields: FormField[]; submitLabel: string | null; external: boolean };
export type Route = { path: string; kind: 'entry' | 'archive' | 'term' | 'author' | 'home-paged'; type: string; entryId?: string; term?: { taxonomy: string; name: string }; page?: number; perPage?: number; listPaths?: string[] };
export type Head = {
  title: string | null;
  description: string | null;
  robots: string | null;
  canonical: string | null;
  og: Record<string, string>;
  twitter: Record<string, string>;
  hreflang: { lang: string; href: string }[];
  jsonLd: unknown[];
  h1: string | null;
  lang: string | null;
};

export const site = siteJson as unknown as {
  origin: string;
  name: string;
  tagline: string | null;
  lang: string;
  logo: string | null;
  favicon: string | null;
  trailingSlash: 'always' | 'never' | 'ignore';
  menus: Record<string, MenuItem[]>;
  brand: { primary: string; ink: string; fonts: { heading: string; body: string }; googleFonts: string | null };
  forms: FormDef[];
  authors: { path: string; name: string }[];
  routes: Route[];
  sitemaps: Record<string, { loc: string; lastmod: string | null; images: string[] }[]>;
  sitemapIndex: string | null;
  feedTypes: string[];
  features?: {
    popups: { id: string; provider: string; format: string; heading: string | null; text: string | null; formAction: string | null; triggers: { type: string; seconds?: number; percent?: number; selector?: string }[]; showEveryDays: number | null; embedScript: string | null; strategy: 'keep-script' | 'rebuild' | 'drop' }[];
    search: { enabled: boolean };
    analytics: { tags: { kind: string; id: string | null; setsCookies: boolean }[]; consent: 'banner' | 'none' | 'undecided' };
  };
};

export const heads = headsJson as unknown as Record<string, Head>;
export const headFor = (path: string): Head | undefined => heads[path] ?? heads[path.replace(/\/$/, '')] ?? heads[`${path}/`];

export const routeFor = (path: string) => site.routes.find((r) => r.path === path);
export const termRoute = (taxonomy: string, name: string) => site.routes.find((r) => r.kind === 'term' && r.term?.taxonomy === taxonomy && r.term?.name === name);
export const archiveRoute = (type: string) => site.routes.find((r) => r.kind === 'archive' && r.type === type && (r.page ?? 1) === 1);
