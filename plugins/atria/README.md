# Atria plugin for Claude Code

Audit a WordPress site for migration to Astro on Cloudflare, then migrate it step by step. Every step asks before it runs.

| Skill | What it does |
|---|---|
| `/atria:audit <site>` | Read-only audit of 5–15 sample pages. Covers what's there, what's at risk, the readiness checklist and the migration plan, then asks: stop or continue. |
| `/atria:readiness <site>` | Walks the checklist (GitHub, Cloudflare, DNS, WordPress access, forms, popups, consent…), recording answers or parking items. |
| `/atria:seo <site>` | Freezes the search footprint (every URL's title, description, canonical, robots, OG, hreflang, schema; redirects; sitemaps; robots.txt; feeds; 404s), plans redirects (plus a redirect-plugin export and Search Console URLs), and walks through preserve-or-fix decisions. Fixes become verification rules with reasons. |
| `/atria:look <site> [faithful\|refresh]` | Reads the live design (fonts, type scale, colours, buttons, spacing, per-section style and screenshots), plans components from the layout outlines, builds a sample and compares every section with the original until it matches (faithful), or rebuilds the same content and brand on a cleaner system (refresh). |
| `/atria:features <site>` | Contact forms → Cloudflare Worker with Turnstile spam protection and email (Email Routing or Resend); newsletter forms keep posting to Kit/Mailchimp; popups keep their triggers and frequency (provider script kept, or rebuilt as a light dialog); Pagefind search with old `?s=` links redirected; analytics carried over behind a consent banner if needed. Settles open questions and tests everything with a dry run. |
| `/atria:deploy <site>` | Preflight (dry-run mode off, secrets kept out of git, GitHub and Cloudflare sign-in, Email Routing, Turnstile), then a private GitHub repository and a Cloudflare staging deploy marked noindex. Each step needs the owner's yes; secrets go only through `wrangler secret put`. The live site and DNS are never touched. |
| `/atria:verify <site> [staging-url]` | Compares staging with the frozen baseline URL by URL (status, redirects, titles, canonicals, schema, links, images, content, sitemaps, feeds, 404) and scores it out of 100. Every difference is fixed or approved by the owner with a reason; staging must stay hidden from search. |
| `/atria:launch <site>` | A go-live guide written for the site: connect the GitHub repository to Cloudflare (exact field values), secrets, domain, DNS switch, sitemaps in Search Console, 30-day watch, rollback. The owner does each step; Atria changes nothing. |
| `/atria:extract <site>` | Extracts content with a playbook per builder (WPBakery, Elementor, Divi/Bricks, block theme, classic), plus a layout outline of every page. Runs a sample first; the whole site only with your approval. Accepts a WXR export (`--wxr`). |


## Command names

Every step has one action name: audit, readiness, extract, seo, look, features, deploy, verify, launch.

- **Claude Code:** `/atria:<action>`, e.g. `/atria:seo`. Claude Code always prefixes plugin skills with the plugin name and a colon, so this format is required.
- **Codex / ChatGPT:** mention `@atria` and then say the action, or use `$atria-<action>`.

## Try it locally

```bash
claude --plugin-dir ./plugins/atria          # from the repo root
```

Then in the session: `/atria:audit example.com`

## Install from this repo (marketplace)

```
/plugin marketplace add HYPHNLabs/atria
/plugin install atria@atria-marketplace
```

From a local checkout, use its path instead of `HYPHNLabs/atria`.

Requires Node 22+. This plugin contains only skills. Each step runs the Atria CLI with `npx -y @hyphnlabs/atria@<version>` (the exact version is written in each skill), which downloads [`@hyphnlabs/atria`](https://www.npmjs.com/package/@hyphnlabs/atria) from npm the first time (about 800 kB); later runs use npm's cache. Each step tells you what it will run and asks first, and Claude Code asks for permission before every command. Reports are written to `.atria/<host>/` in the current folder.

To run the skills against a local build of the CLI, see CONTRIBUTING.md in the repository.

The packages for the other platforms (`plugins/atria-*`) are generated from this folder. After changing anything here, run `pnpm build:plugins` from the repo root.

## Data and network access

Atria runs on your computer. HYPHNLabs runs no server for it, and Atria sends no telemetry or usage data to HYPHNLabs or anyone else.

What it contacts, and when:

- The site you name: Atria reads its public pages, `robots.txt` and sitemaps, and looks up its DNS records. It respects `robots.txt` unless you tell it otherwise.
- npm: the first run of a step downloads the Atria CLI ([`@hyphnlabs/atria`](https://www.npmjs.com/package/@hyphnlabs/atria)).
- Playwright's download servers: only if you agree to the one-time browser setup for screenshots.
- GitHub, through your own `gh` sign-in: only in the deploy step, to create a private repository for the new site.
- Cloudflare, through your own `wrangler` sign-in: only in the deploy and launch steps, to deploy the new site to your account.

What it stores: reports, the site's extracted content, screenshots and your readiness answers, all in `.atria/<site>/` in the folder you run it from. Public pages can include names or email addresses (an author name, a contact address), so these files can too. Nothing leaves your computer except the deploys above, which go to your own GitHub and Cloudflare accounts.
