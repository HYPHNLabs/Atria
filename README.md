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
