# Atria

Moves WordPress sites to Astro on Cloudflare, keeping pages, URLs and SEO, and proves nothing broke with a per-URL verification report.

- Plan: [PLAN.md](PLAN.md) · Caret project **ATR**
- Research: [research/](research/)

## Engine (packages/engine)

```bash
pnpm install
pnpm atria audit <url>        # inventory + complexity + HTML report
pnpm atria extract <url>      # content, media, menus, forms → manifest
pnpm atria baseline <url>     # freeze SEO fields + screenshots per URL
pnpm atria verify <url> --candidate <staging-url>
```

Workspaces live in `.atria/<host>/` (git-ignored): `manifest.json`, `baseline/`, `content/`, `reports/`.
Requires Node 22.18+ (runs TypeScript directly) and `npx playwright install chromium` for screenshots.

## Full pipeline (pilot: example.com)

```bash
pnpm atria audit example.com
pnpm atria extract example.com
pnpm atria baseline example.com          # frozen reference: SEO fields, redirects, screenshots
pnpm atria build example.com             # generates .atria/example.com/site (Astro + Cloudflare Worker)
cd .atria/example.com/site && pnpm install && pnpm build && pnpm preview   # wrangler dev on :8787
pnpm atria verify example.com --candidate http://127.0.0.1:8787
```

The site template lives in `packages/template`; the builder copies it and writes `src/data/site.json`,
`src/data/heads.json` (each URL's original `<head>`), `src/content/**.md`, `public/` (robots, `_redirects`,
legacy uploads at their original paths) and `wrangler.jsonc`.

Tests: `pnpm --filter @atria/engine test` (unit) and `test:it` (seeded-regression run against the live pilot).
