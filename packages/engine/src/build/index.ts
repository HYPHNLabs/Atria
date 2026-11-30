// Step 4: build. Generates a Refresh-tier Astro site from the manifest and
// the frozen baseline:
//   - every URL the old site served (entries, archives, term pages, paged home)
//   - each page's <head> copied from the baseline, so SEO parity holds by construction
//   - content as Markdown collections, forms re-wired by provider
//   - sitemaps under their old names, robots.txt, feeds, 404, redirects
//   - every legacy upload at its old path
// The output is a normal Astro project the customer owns.
import { cp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import type { BaselinePage, BaselineSite } from '../baseline/index.ts';
import { pool, USER_AGENT } from '../http.ts';
import type { Manifest } from '../manifest.ts';
import { fileKey, hostSlug, pathOf, sameSite } from '../urls.ts';
import { readJson, writeJson, type Workspace } from '../workspace.ts';
import { externallyHosted } from '../extract/clean.ts';
import { pickBrand } from './brand.ts';
import { googleFontsUrl, tokensCss, type Tokens } from '../look/plan.ts';
import type { Design } from '../look/capture.ts';
import type { FeaturePlan } from '../features/plan.ts';
import { readDeploySettings } from '../deploy/index.ts';

// The Astro starter: next to the bundled CLI in the npm package (dist/template),
// or packages/template in a source checkout. ATRIA_TEMPLATE overrides both.
const HERE = dirname(fileURLToPath(import.meta.url));
export function templateDir(): string {
  const candidates = [process.env.ATRIA_TEMPLATE, resolve(HERE, 'template'), resolve(HERE, '../../../template')].filter((c): c is string => Boolean(c));
  const found = candidates.find((c) => existsSync(join(c, 'package.json')) && existsSync(join(c, 'worker', 'index.ts')));
  if (!found) throw new Error(`Atria's site template is missing (looked in ${candidates.join(', ')}). Reinstall Atria, or set ATRIA_TEMPLATE.`);
  return found;
}

type Route = { path: string; kind: 'entry' | 'archive' | 'term' | 'author' | 'home-paged'; type: string; entryId?: string; term?: { taxonomy: string; name: string }; page?: number; perPage?: number; listPaths?: string[] };
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
const yaml = (o: Record<string, unknown>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join('\n');

export async function runBuild(ws: Workspace, manifest: Manifest, opts: { out?: string; downloadUploads: boolean; resetTemplate?: boolean; log: (s: string) => void }) {
  const { log } = opts;
  const audit = manifest.audit;
  const ex = manifest.extraction;
  if (!audit || !ex) throw new Error('Run audit and extract first.');
  const origin = manifest.origin;
  const out = opts.out ? resolve(opts.out) : join(ws.root, 'site');
  const site = await readJson<BaselineSite>(join(ws.baselineDir, 'site.json'));
  const pagesDir = join(ws.baselineDir, 'pages');
  const baseline = await Promise.all((await readdir(pagesDir)).map((f) => readJson<BaselinePage>(join(pagesDir, f))));
  const basePage = new Map(baseline.map((p) => [p.path, p]));

  // ---- project files from the template (generated data is rewritten each run) ----
  const TEMPLATE = templateDir();
  await mkdir(out, { recursive: true });
  // Template files are copied once: components refined during the look step
  // are the customer's code and must survive rebuilds (--reset-template overwrites).
  // The filter looks only below the template folder: the npm package keeps it
  // under node_modules/.../dist/template.
  const skip = (src: string) => /(^|\/)(node_modules|dist|\.astro|\.wrangler)(\/|$)/.test(src.slice(TEMPLATE.length)) || src === join(TEMPLATE, 'gitignore');
  await cp(TEMPLATE, out, { recursive: true, force: Boolean(opts.resetTemplate), errorOnExist: false, filter: (src) => !skip(src) });
  // The Worker and .gitignore are Atria's plumbing (staging noindex, secrets kept
  // out of git), not the customer's design, so they always follow the template.
  // npm drops files named .gitignore, so the published template ships it as `gitignore`.
  await cp(join(TEMPLATE, 'worker/index.ts'), join(out, 'worker/index.ts'), { force: true });
  const gitignore = existsSync(join(TEMPLATE, '.gitignore')) ? '.gitignore' : 'gitignore';
  await cp(join(TEMPLATE, gitignore), join(out, '.gitignore'), { force: true });
  await rm(join(out, 'src/content'), { recursive: true, force: true });
  await rm(join(out, 'src/data/sections'), { recursive: true, force: true });
  await mkdir(join(out, 'src/data/sections'), { recursive: true });

  // ---- content ----
  const tokensMode = (await readJson<Tokens>(join(ws.root, 'design', 'tokens.json')).catch(() => null))?.mode ?? 'refresh';
  const design = await readJson<Design>(join(ws.root, 'design', 'design.json')).catch(() => null);
  const routes: Route[] = [];
  const entryIdByPath = new Map<string, string>();
  for (const e of ex.entries) {
    if (e.type === 'archive') continue;
    const id = `${slugify(e.type)}--${slugify(fileKey(e.path))}`;
    entryIdByPath.set(e.path, id);
    const fm = {
      slug: id,
      title: e.title,
      path: e.path,
      type: e.type,
      date: e.date,
      modified: e.modified,
      author: e.author,
      excerpt: e.excerpt,
      terms: e.terms,
      featuredImage: e.featuredImage,
      order: e.order,
      prev: e.prev,
      next: e.next,
      hasH1: /^#\s/m.test(e.markdown),
    };
    const file = join(out, 'src/content', slugify(e.type), `${slugify(fileKey(e.path))}.md`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `---\n${yaml(fm)}\n---\n\n${e.markdown}\n`);
    // Builder pages are rebuilt section by section from their layout outline.
    if (['elementor', 'wpbakery', 'divi', 'bricks'].includes(e.playbook) && e.layout.filter((x) => x.html).length > 1) {
      // Faithful styling: the captured style of the same section (matched by heading, else position).
      const shots = (design?.sectionShots ?? []).filter((x) => x.page === e.path);
      const norm = (t: string | null) => (t ?? '').toLowerCase().replace(/\W+/g, ' ').trim();
      await writeJson(
        join(out, 'src/data/sections', `${id}.json`),
        e.layout
          .filter((x) => x.html)
          .map(({ index, role, heading, columns, images, buttons, background, bgImage, html, cols, spans }, pos) => {
            const captured = (heading && shots.find((x) => x.style?.heading && norm(x.style.heading) === norm(heading))?.style) || shots[pos]?.style || null;
            // Faithful keeps the old section styling; refresh keeps only what belongs to the
            // content itself (icon sizes), and lets the new design system do the rest.
            const style = !captured ? null : tokensMode === 'faithful' ? captured : { align: captured.align, bg: null, padY: 0, card: null, iconMax: captured.iconMax };
            return { index, role, heading, columns, images, buttons, background, bgImage, html, cols, spans, style };
          }),
      );
    }
    routes.push({ path: e.path, kind: 'entry', type: e.type, entryId: id });
  }

  // Archives, term pages and paged home: URLs the old site served without an entry.
  const allTerms = new Map<string, string>(); // "category/slug" → name
  for (const e of ex.entries) for (const [tax, names] of Object.entries(e.terms)) for (const n of names) allTerms.set(`${tax}/${slugify(n)}`, n);
  for (const p of baseline) {
    if (p.status !== 200 || entryIdByPath.has(p.path) || p.chain.length > 1) continue;
    const seg = p.path.split('/').filter(Boolean);
    const paged = p.path.match(/^\/([^/]+)\/page\/(\d+)\/?$/);
    if (paged && ex.entries.some((e) => e.type === paged[1])) {
      routes.push({ path: p.path, kind: 'archive', type: paged[1], page: Number(paged[2]) });
      continue;
    }
    if (p.type === 'archive' || (seg.length === 1 && ex.entries.some((e) => e.type === seg[0]))) routes.push({ path: p.path, kind: 'archive', type: seg[0] });
    else if (['category', 'tag'].includes(p.type) || ['category', 'tag'].includes(seg[0])) {
      const taxonomy = seg[0] === 'tag' ? 'tag' : 'category';
      const name = allTerms.get(`${taxonomy}/${seg.at(-1)}`) ?? p.snapshot?.h1[0] ?? seg.at(-1)!;
      routes.push({ path: p.path, kind: 'term', type: taxonomy, term: { taxonomy, name } });
    } else if (seg[0] === 'author' && seg.length === 2) routes.push({ path: p.path, kind: 'author', type: 'author' });
    else if (/^\/page\/\d+\/?$/.test(p.path)) routes.push({ path: p.path, kind: 'home-paged', type: 'page' });
  }
  for (const r of routes.filter((x) => x.kind === 'archive')) {
    // Page size from the old site's last served page: N pages for T entries.
    const lastPage = Math.max(...routes.filter((x) => x.kind === 'archive' && x.type === r.type).map((x) => x.page ?? 1));
    const total = ex.entries.filter((e) => e.type === r.type).length;
    r.perPage = lastPage > 1 ? Math.ceil(total / lastPage) : undefined;
    r.page ??= 1;
  }
  // Listing pages show exactly the entries the old page showed, in its order:
  // WordPress's paging, sticky posts and widgets are hard to recompute, but
  // the baseline recorded the result.
  const entryPaths = new Set(ex.entries.filter((e) => e.type !== 'page' && e.type !== 'archive').map((e) => e.path));
  for (const r of routes.filter((x) => x.kind !== 'entry')) {
    const links = basePage.get(r.path)?.snapshot?.links ?? [];
    const listed = links.filter((l) => entryPaths.has(l));
    if (listed.length) r.listPaths = listed;
  }
  const covered = new Set(routes.map((r) => r.path));
  // Query variants are served by their path on a static host.
  const uncovered = baseline.filter((p) => p.status === 200 && p.chain.length === 1 && !covered.has(p.path) && !p.path.includes('?') && !(p.contentType ?? '').includes('xml') && !p.path.startsWith('/feed'));
  for (const u of uncovered) log(`  no route for ${u.path} (${u.type}); it will fail verification until handled`);

  // ---- heads: the old site's <head>, frozen in the baseline ----
  const heads: Record<string, unknown> = {};
  for (const r of routes) {
    const s = basePage.get(r.path)?.snapshot;
    if (!s) continue;
    heads[r.path] = { title: s.title, description: s.description, robots: s.robots, canonical: s.canonical, og: s.og, twitter: s.twitter, hreflang: s.hreflang, jsonLd: s.jsonLd, h1: s.h1[0] ?? null, lang: s.lang };
  }

  // ---- features plan (forms, popups, search, analytics); see /atria:features ----
  const features = await readJson<FeaturePlan>(join(ws.root, 'features.json')).catch(() => null);
  const formRoutes = Object.fromEntries((features?.forms ?? []).filter((f) => f.handling === 'worker' && f.destination).map((f) => [f.id, f.destination!]));

  // ---- site data ----
  const paths = audit.inventory.map((i) => i.path).filter((p) => p !== '/');
  const trailingSlash = paths.length && paths.every((p) => p.endsWith('/')) ? 'always' : paths.every((p) => !p.endsWith('/')) ? 'never' : 'ignore';
  const sitemapRefs = [...(site.robotsTxt ?? '').matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => pathOf(m[1]).replace(/^\//, ''));
  const sitemapIndex = sitemapRefs.find((n) => !(n in site.sitemaps)) ?? null;
  const local = (u: string | null) => (u && sameSite(new URL(u, origin).toString(), origin) ? pathOf(new URL(u, origin).toString()) : u);
  // Design tokens: from the look step if it ran (faithful or refresh), else a refresh from the brand.
  const tokens = await readJson<Tokens>(join(ws.root, 'design', 'tokens.json')).catch(() => null);
  const picked = pickBrand(ex.brand);
  const brand = tokens ? { ...picked, primary: tokens.colors.primary, ink: tokens.colors.ink, fonts: { heading: tokens.fontHeading, body: tokens.fontBody }, googleFonts: googleFontsUrl(tokens) } : picked;
  await mkdir(join(out, 'src/styles'), { recursive: true });
  if (tokens) await writeFile(join(out, 'src/styles/tokens.css'), tokensCss(tokens));
  else
    await writeFile(
      join(out, 'src/styles/tokens.css'),
      tokensCss({ mode: 'refresh', fontHeading: picked.fonts.heading, fontBody: picked.fonts.body, sizes: { body: 17, h1: 54, h2: 36, h3: 23 }, weights: { heading: 600, body: 400 }, lineHeight: { body: 1.65, heading: 1.12 }, tracking: { heading: -0.02 }, colors: { ink: picked.ink, muted: '#5f5f66', ground: '#ffffff', surface: '#f6f6f7', primary: picked.primary, onPrimary: '#ffffff', line: '#e7e7ea' }, radius: { button: '999px', card: '16px' }, container: 1200, sectionY: 96, gap: 32 }),
    );
  await writeJson(join(out, 'src/data/site.json'), {
    origin,
    name: ex.site.name ?? new URL(origin).host,
    tagline: ex.site.tagline,
    // Full language tag (en-US): pages and search must agree, or search indexes split by language.
    lang: ex.site.language ?? 'en',
    logo: local(ex.site.logo),
    favicon: local(ex.site.favicon),
    trailingSlash,
    menus: ex.menus,
    brand,
    forms: ex.forms.map((f) => ({ ...f, external: externallyHosted(f.plugin) })),
    authors: routes.filter((r) => r.kind === 'author').map((r) => ({ path: r.path, name: basePage.get(r.path)?.snapshot?.h1[0] ?? r.path.split('/').filter(Boolean).pop() })),
    routes,
    sitemaps: site.sitemaps,
    sitemapIndex,
    feedTypes: site.feeds['/feed/'] === 200 ? ['post'] : [],
    features: features
      ? { popups: features.popups, search: { enabled: features.search.enabled }, analytics: { tags: features.analytics.tags, consent: features.analytics.consent === 'banner' ? 'banner' : 'none' } }
      : { popups: [], search: { enabled: false }, analytics: { tags: [], consent: 'none' } },
  });
  await writeJson(join(out, 'src/data/heads.json'), heads);

  // ---- public: robots, redirects, uploads ----
  await mkdir(join(out, 'public'), { recursive: true });
  if (site.robotsTxt) await writeFile(join(out, 'public/robots.txt'), site.robotsTxt);
  const redirects = baseline
    .filter((p) => p.chain.length > 1 && sameSite(p.chain.at(-1)!.url, origin) && p.finalPath !== p.path)
    .map((p) => `${p.path} ${p.finalPath} 301`);
  await writeFile(join(out, 'public/_redirects'), `# Generated by Atria from the old site's redirects\n${redirects.join('\n')}\n`);

  // The logo and favicon are always needed, whatever the scope.
  for (const u of [ex.site.logo, ex.site.favicon]) {
    if (!u) continue;
    const abs = new URL(u, origin).toString();
    if (sameSite(abs, origin) && !site.uploads.includes(pathOf(abs))) site.uploads.push(pathOf(abs));
  }
  let downloaded = 0;
  let failed = 0;
  if (opts.downloadUploads) {
    // Cache downloads per site so rebuilds don't re-fetch.
    const cache = join(ws.root, 'uploads-cache');
    log(`Copying ${site.uploads.length} legacy uploads`);
    await pool(site.uploads, async (p) => {
      const cached = join(cache, decodeURIComponent(p));
      const exists = await stat(cached).then((s) => s.size > 0).catch(() => false);
      if (!exists) {
        const res = await fetch(origin + p, { headers: { 'user-agent': USER_AGENT } }).catch(() => null);
        if (!res?.ok || !res.body) return void failed++;
        await mkdir(dirname(cached), { recursive: true });
        await pipeline(Readable.fromWeb(res.body as never), createWriteStream(cached));
        downloaded++;
      }
    });
    await cp(cache, join(out, 'public'), { recursive: true });
    if (failed) log(`  ${failed} uploads could not be fetched (already broken on the old site?)`);
  }

  // ---- Cloudflare config (staging domain and public Turnstile key from /atria:deploy) ----
  const deploy = await readDeploySettings(ws);
  if (deploy.turnstileSiteKey) await writeFile(join(out, '.env.production'), `PUBLIC_TURNSTILE_SITE_KEY=${deploy.turnstileSiteKey}\n`);
  const name = `atria-${hostSlug(origin).replace(/\./g, '-')}`.slice(0, 60);
  await writeFile(
    join(out, 'wrangler.jsonc'),
    JSON.stringify(
      {
        $schema: 'node_modules/wrangler/config-schema.json',
        name,
        main: 'worker/index.ts',
        compatibility_date: '2026-10-01',
        assets: {
          directory: './dist',
          binding: 'ASSETS',
          not_found_handling: '404-page',
          html_handling: trailingSlash === 'always' ? 'auto-trailing-slash' : 'drop-trailing-slash',
          // "/" goes through the Worker only to redirect old ?s= search links.
          run_worker_first: ['/api/*', '/feed', '/feed/', '/comments/feed/', ...(features?.search.enabled ? ['/'] : [])],
        },
        vars: { FORM_ROUTES: JSON.stringify(formRoutes), ...(features?.delivery.from ? { FORM_FROM: features.delivery.from } : {}) },
        ...(features?.delivery.service === 'email-routing' && Object.keys(formRoutes).length
          ? { send_email: [{ name: 'SEND_EMAIL', allowed_destination_addresses: [...new Set(Object.values(formRoutes))] }] }
          : {}),
        observability: { enabled: true },
        // Staging: same site, every request through the Worker so it can add
        // X-Robots-Tag: noindex and a blocking robots.txt.
        env: {
          staging: {
            name: `${name}-staging`,
            ...(deploy.stagingDomain ? { routes: [{ pattern: deploy.stagingDomain, custom_domain: true }], workers_dev: false } : {}),
            vars: { FORM_ROUTES: JSON.stringify(formRoutes), STAGING: '1', ...(features?.delivery.from ? { FORM_FROM: features.delivery.from } : {}) },
            assets: { directory: './dist', binding: 'ASSETS', not_found_handling: '404-page', html_handling: trailingSlash === 'always' ? 'auto-trailing-slash' : 'drop-trailing-slash', run_worker_first: true },
            ...(features?.delivery.service === 'email-routing' && Object.keys(formRoutes).length
              ? { send_email: [{ name: 'SEND_EMAIL', allowed_destination_addresses: [...new Set(Object.values(formRoutes))] }] }
              : {}),
          },
        },
      },
      null,
      2,
    ) + '\n',
  );

  return { out, routes: routes.length, uncovered: uncovered.length, redirects: redirects.length, uploads: site.uploads.length, downloaded, failed };
}
