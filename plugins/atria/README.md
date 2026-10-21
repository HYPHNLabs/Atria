# Atria plugin for Claude Code

Audit a WordPress site for migration to Astro on Cloudflare, then migrate it step by step. Every step asks before it runs.

| Skill | What it does |
|---|---|
| `/atria:audit <site>` | Read-only audit of 5–15 sample pages. Covers what's there, what's at risk, the readiness checklist and the migration plan, then asks: stop or continue. |
| `/atria:readiness <site>` | Walks the checklist (GitHub, Cloudflare, DNS, WordPress access, forms, popups, consent…), recording answers or parking items. |
| `/atria:extract <site>` | Extracts content with a playbook per builder (WPBakery, Elementor, Divi/Bricks, block theme, classic), plus a layout outline of every page. Runs a sample first; the whole site only with your approval. Accepts a WXR export (`--wxr`). |

Coming next: `seo`, `look`, `features`, `deploy`, `verify`, `launch`.

## Try it locally

```bash
claude --plugin-dir ./plugins/atria          # from the repo root
```

Then in the session: `/atria:audit example.com`

## Install from this repo (marketplace)

```
/plugin marketplace add <local path>
/plugin install atria@atria-marketplace
```

Requires Node 22+. Reports are written to `.atria/<host>/` in the current folder.
The CLI in `bin/` is a bundle of `packages/engine`. Rebuild it with `pnpm --filter @atria/engine bundle`.
