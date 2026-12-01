# Atria

Atria audits a WordPress site and moves it to Astro on Cloudflare one step at a time. It keeps your pages, URLs and SEO, and checks the new site against the old one URL by URL before anything goes live.

Atria is a plugin for **Claude Code** and **Codex**, with packages for **Cursor**, **Grok Build**, **Antigravity**, **Hermes Agent** and **Gemini CLI**. It runs on your own machine, and every step asks before it changes anything. It never touches your live site or your DNS.

- Website: [atria.hyphnlabs.com](https://atria.hyphnlabs.com)
- By [HYPHNLabs](https://hyphnlabs.com)
- Licence: Apache-2.0

## Why Atria

- The audit reads 5 to 15 sample pages and changes nothing. It lists what's on the site, what could break and what you'll need before any work starts.
- Titles, descriptions, canonicals, schema, sitemaps and redirects are recorded first, so each old URL either stays the same on the new site or redirects to its new address.
- The verify step compares staging with the original, URL by URL, and scores it out of 100. You fix or approve every difference before launch.
- The new site is static pages on Cloudflare. Contact forms run on a Cloudflare Worker, search uses Pagefind, and analytics load only after visitors consent, so there are no WordPress plugins or PHP host left to update.
- Staging is hidden from search engines, and going live is a guide you follow yourself. Atria never changes your DNS.

## Quick start

1. Install the plugin in [Claude Code](#install-in-claude-code) or [Codex](#install-in-codex), or one of the [other platforms](#other-platforms), as described below.
2. Open a new session in an empty folder.
3. Run the audit: `/atria:audit example.com` in Claude Code, `$atria-audit example.com` in Codex, or the [command for your platform](#other-platforms).
4. Open the report at `.atria/<site>/reports/audit.html`, then go on to the next step it suggests.

## The steps

| Step | Claude Code | Codex | What it does |
|---|---|---|---|
| Audit | `/atria:audit <site>` | `$atria-audit` | Read-only audit of 5–15 sample pages: what's on the site, what's at risk, a readiness checklist and a migration plan. Then asks whether to stop or carry on. |
| Readiness | `/atria:readiness <site>` | `$atria-readiness` | Goes through the checklist with you (GitHub, Cloudflare, DNS, WordPress access, forms, popups, consent) and records each answer or parks it for later. |
| Extract | `/atria:extract <site>` | `$atria-extract` | Extracts content, media, menus, forms and a layout outline of every page, with a playbook per page builder. Runs a sample first and does the whole site only once you approve. |
| SEO | `/atria:seo <site>` | `$atria-seo` | Freezes the search footprint (titles, descriptions, canonicals, schema, redirects, sitemaps, feeds, 404s), plans the redirects and asks you to preserve or fix each issue. |
| Look | `/atria:look <site>` | `$atria-look` | Rebuilds the look and feel, either faithful to the current design or refreshed on a cleaner system, and compares each section with the original. |
| Features | `/atria:features <site>` | `$atria-features` | Contact forms on a Cloudflare Worker with Turnstile, newsletter forms, popups, Pagefind search and analytics behind a consent banner. |
| Deploy | `/atria:deploy <site>` | `$atria-deploy` | Creates a private GitHub repository and deploys to a Cloudflare staging URL hidden from search. You approve each step. |
| Verify | `/atria:verify <site>` | `$atria-verify` | Compares staging with the frozen baseline, URL by URL, and gives a score out of 100. You fix or approve every difference. |
| Launch | `/atria:launch <site>` | `$atria-launch` | A go-live guide written for your site. You follow it; Atria changes nothing. |

In Codex you can also mention `@atria` and say what you want, for example: `@atria audit example.com`. Cursor, Grok Build and Antigravity use `/atria-audit` and so on; Hermes Agent and Gemini CLI use the same `/atria:audit` commands as Claude Code.

Reports and working files are written to `.atria/<host>/` in the folder you run it from.

## Requirements

- An agent that can run commands on your machine (any of the platforms above, in its desktop or terminal app).
- Node.js 22 or newer, with internet access the first time you run a step. The plugin itself is only skills (Markdown). Each step runs the Atria CLI with `npx -y @hyphnlabs/atria@<version>`, which downloads it from npm the first time ([`@hyphnlabs/atria`](https://www.npmjs.com/package/@hyphnlabs/atria), about 800 kB); later runs use npm's cache. Each step says what it will run and asks before running it.
- For screenshots in the look and verify steps: a one-time headless browser setup (Playwright and Chromium, about 150 MB). The step prints the exact command and asks before running it.
- For deploy and launch: a GitHub account (`gh` signed in) and a Cloudflare account (`wrangler` signed in).
- Only audit or migrate sites you own or have permission to work on.

## Data and network access

The plugins and the CLI run on your computer. They use no HYPHNLabs server and send no telemetry or usage data to HYPHNLabs or anyone else. (The separate hosted audit below is the only Atria service that runs on a server.)

What it contacts, and when:

- The site you name: Atria reads its public pages, `robots.txt` and sitemaps, and looks up its DNS records. It respects `robots.txt` unless you tell it otherwise.
- npm: the first run of a step downloads the Atria CLI ([`@hyphnlabs/atria`](https://www.npmjs.com/package/@hyphnlabs/atria)).
- Playwright's download servers: only if you agree to the one-time browser setup for screenshots.
- GitHub, through your own `gh` sign-in: only in the deploy step, to create a private repository for the new site.
- Cloudflare, through your own `wrangler` sign-in: only in the deploy and launch steps, to deploy the new site to your account.

What it stores: reports, the site's extracted content, screenshots and your readiness answers, all in `.atria/<site>/` in the folder you run it from. Public pages can include names or email addresses (an author name, a contact address), so these files can too. Nothing leaves your computer except the deploys above, which go to your own GitHub and Cloudflare accounts.

## Hosted audit (remote MCP)

`packages/server` runs the audit, and only the audit, as a public service: a remote MCP server for ChatGPT, Codex and Claude (`https://mcp.atria.hyphnlabs.com/mcp`, once deployed) and the API behind the free-audit form on atria.hyphnlabs.com. Its tools are read-only: `audit_site`, `get_audit` and `readiness_checklist`. Migration steps never run on the server; they stay in the local skills, where you approve each change.

The server receives the address of the site to audit, reads that public site the same way the CLI does (honouring `robots.txt`, a sample of 5 to 15 pages), keeps the result and the HTML report for 30 days, and holds visitor IP addresses in memory only, for rate limiting. It refuses private and internal network addresses, runs one audit at a time and has per-IP and global limits.

Details, the API contract and the OpenAI submission steps: [docs/hosted-service.md](docs/hosted-service.md). Hosting on a small VM behind a Cloudflare Tunnel: [deploy/README.md](deploy/README.md).

## Install in Claude Code

From the Claude Code plugin directory, once Atria is listed: open `/plugin`, find **Atria**, and install it.

From this repository:

```
/plugin marketplace add HYPHNLabs/Atria
/plugin install atria@atria-marketplace
```

Or from a terminal:

```bash
claude plugin marketplace add HYPHNLabs/Atria
```

```bash
claude plugin install atria@atria-marketplace
```

Then start with `/atria:audit example.com`.

To try a local checkout without installing it: `claude --plugin-dir ./plugins/atria`.

## Install in Codex

From the Codex plugin directory, once Atria is listed: search for **Atria** and add it.

From this repository:

```bash
codex plugin marketplace add HYPHNLabs/Atria
```

```bash
codex plugin add atria@atria-marketplace
```

From a local checkout, pass its path instead: `codex plugin marketplace add ./atria`.

Then start a new Codex session and type `$atria-audit example.com`, or `@atria audit example.com`.

The skills need a shell and Node on your machine, so they're available in Codex only (CLI, IDE extension or desktop app), not in ChatGPT.

## Other platforms

These packages are generated from the Claude Code plugin, so the steps are the same everywhere. Formats, submission status and name checks are in [docs/platforms.md](docs/platforms.md). Each one needs Node 22+ and a shell on your machine.

### Install in Cursor or Grok Build

Cursor and xAI's Grok Build read the same plugin format.

- In the Cursor or Grok Build desktop app: Customize, then Install, then **From GitHub Repository**, and enter `https://github.com/HYPHNLabs/Atria`.
- In the `grok` terminal app, from a checkout: `grok --plugin-dir ./plugins/atria-cursor`, or copy that folder to `~/.grok/plugins/atria`.
- From a checkout in Cursor: copy `plugins/atria-cursor` to `~/.cursor/plugins/local/atria` and run **Developer: Reload Window**.

Then type `/atria-audit example.com`.

### Install in Antigravity

One package covers the Antigravity app and the `agy` CLI:

```bash
agy plugin install https://github.com/HYPHNLabs/Atria/tree/main/plugins/atria-antigravity
```

From a checkout: `agy plugin install ./plugins/atria-antigravity`. Then type `/atria-audit example.com` in the app or in `agy`.

### Install in Hermes Agent

```bash
hermes plugins install HYPHNLabs/Atria/plugins/atria-hermes --enable
```

Then type `/atria:audit example.com`.

### Install in Gemini CLI

Gemini CLI's own docs say the Antigravity CLI replaced it. If you still use it, install from the latest release:

```bash
gemini extensions install https://github.com/HYPHNLabs/Atria
```

Or from a checkout:

```bash
gemini extensions install ./plugins/atria-gemini
```

Then type `/atria:audit example.com`.

## How it's built

```
plugins/atria/          Claude Code plugin (source of truth): skills, manifest, icon. Markdown, JSON and one PNG only
plugins/atria-codex/    Codex package, generated from plugins/atria. Do not edit by hand
plugins/atria-cursor/   Cursor and Grok Build package (generated)
plugins/atria-antigravity/ Antigravity package (generated)
plugins/atria-hermes/   Hermes Agent package (generated)
plugins/atria-gemini/   Gemini CLI extension (generated)
packages/engine/        The engine behind the CLI (TypeScript)
packages/cli/           The npm package @hyphnlabs/atria: the engine bundled into one file, plus the template
packages/template/      The Astro + Cloudflare Worker site template
packages/server/        The hosted audit service: remote MCP server and website API (audit only)
deploy/                 Deployment kit for the hosted service (systemd, Cloudflare Tunnel, update script)
scripts/build-plugins.mjs Builds every generated package (one module per platform in scripts/targets/)
scripts/version.mjs     Sets or checks the plugin version and the CLI version the skills pin
scripts/check-plugin.mjs Checks plugins/atria against the plugin directory's file and allowed-tools rules
.claude-plugin/         Claude Code marketplace
.agents/plugins/        Codex marketplace
.cursor-plugin/         Cursor and Grok Build marketplace (generated)
```

Every package uses the same skill files. `scripts/build-plugins.mjs` copies each `plugins/atria/skills/<action>` into each platform's package, rewrites the few Claude Code-specific parts (for Codex, `/atria:<action>` becomes `$atria-<action>`, and the arguments and question tool are replaced) and writes that platform's manifests from the Claude manifest. It fails if any Claude-only text is left, and CI fails if a generated package is out of date.

```bash
pnpm build:plugins   # regenerate every plugins/atria-* package after changing plugins/atria
pnpm check:plugins   # fail if any generated package is out of date
pnpm pack:plugins    # also write upload archives such as dist/atria-codex-<version>.zip
```

## Working on the engine

```bash
pnpm install
pnpm atria audit <url>                            # inventory, complexity, HTML report
pnpm atria extract <url>                          # content, media, menus, forms → manifest
pnpm atria baseline <url>                         # freeze SEO fields and screenshots per URL
pnpm atria build <url>                            # generate .atria/<host>/site (Astro + Cloudflare Worker)
pnpm atria verify <url> --candidate <staging-url>
```

The plugins don't contain the CLI. Every skill runs it as `npx -y @hyphnlabs/atria@<version>`, with the version written out in the skill, in the Claude Code plugin and every generated package. `pnpm bundle` builds the npm package in `packages/cli/dist/`. To run the skills against a local build, see [CONTRIBUTING.md](CONTRIBUTING.md). Releases are described in [RELEASING.md](RELEASING.md).

Tests: `pnpm test`.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Licence

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
