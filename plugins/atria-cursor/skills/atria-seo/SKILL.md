---
name: atria-seo
description: Freeze a WordPress site's search footprint before migration (every URL's title, description, canonical, robots, Open Graph, hreflang and structured data; redirects; sitemaps; robots.txt; feeds; 404 behaviour), plan the redirects, and walk the owner through preserve-or-fix decisions on SEO issues. Sample first, whole site with approval. Run after /atria-extract.
argument-hint: "<site-url> [--redirects plugin-export.csv] [--gsc search-console-pages.csv]"
disable-model-invocation: true
---

<!-- Generated from plugins/atria/skills/seo/SKILL.md by scripts/build-plugins.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md. The Atria CLI runs through `npx` at the version pinned in the commands below (needs Node 22+; the first run downloads it from npm). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on. If nobody can answer, as in a scheduled or unattended run, stop instead of going ahead.

# Atria: freeze and preserve SEO

Rankings survive a migration when every URL, title, canonical and redirect survives. This step records them **before anything changes** and agrees with the owner on what, if anything, should improve.

The default for everything is **preserve**: change nothing that Google already ranks.

## 1. Check inputs

The site is the address the user gave, with any options they added. Read `.atria/<host>/reports/audit.json`. If it's missing, tell the user to run `/atria-audit` first and stop.

Read `.atria/<host>/readiness.json`, if present, for two optional inputs:
- **Redirect rules:** a CSV from Redirection, Rank Math or Yoast. Pass it as `--redirects <file>`. Rules held in a redirect plugin are invisible from outside, so without the export they would be lost.
- **Search Console:** the Pages → Indexed export CSV. Pass it as `--gsc <file>`. It lists URLs Google still knows that the sitemaps may not.

If the audit found a redirect plugin and there's no export, say so and ask whether to continue without it.

## 2. Sample freeze

**Before the first command:** this step runs the Atria CLI with `npx -y @hyphnlabs/atria@0.1.1`. Unless the user already agreed earlier in this conversation, tell them that npx downloads the Atria CLI from npm (`@hyphnlabs/atria`, about 800 kB) the first time, and that it needs Node.js 22 or newer. Ask the user whether to go ahead, and stop if they say no.

Run:

```bash
npx -y @hyphnlabs/atria@0.1.1 seo "<site>" --limit 10 [--redirects <csv>] [--gsc <csv>]
```

If the command fails because `node` or `npx` is not found, Node.js is older than 22 (check with `node --version`), or npm could not download `@hyphnlabs/atria`, tell the user what it said and stop: Atria needs Node.js 22 or newer (https://nodejs.org) and internet access to the npm registry the first time.

Read `.atria/<host>/reports/seo.md` and summarise it:
- URLs frozen (live, redirecting, gone)
- redirects to carry over
- sitemaps, robots.txt, structured data types
- the URL rules (https, www, trailing slash, 404)

**Parked items:** the report ends with **Parked for later** (from `/atria-readiness`). Tell the owner about any item marked ⛔ (this step can't finish without it) or ⚠️ (this step runs with the fallback shown). If the checklist hasn't been walked yet, the section says so; suggest `/atria-readiness` but don't block on it unless an item is ⛔.

## 3. Full freeze, with approval

Ask the user:
- **Freeze the whole site** (all URLs; HTTP only, no screenshots)
- **Stop here**

Then run without `--limit`. This is needed before launch: verification can only check URLs that were frozen. If screenshots will be wanted for the look step, add `--screenshots`. If it stops because it **needs a headless browser** (Playwright + Chromium), explain that this one-time setup downloads about 150 MB into `~/.atria/runtime` and ask before running the exact command it printed. On yes, run it, then re-run the step.

## 4. Preserve-or-fix decisions

For each issue in `seo.json` → `issues`:
- Show its title, how many pages it affects (with examples), and its `choice` text.
- Ask the user: **Preserve** (default, recommended) / **Fix during migration** / **Decide later**.

Group the info-level issues into one question so the user isn't asked a dozen times. Ask high-severity ones individually.

Some issues aren't a choice:
- `soft-404` is always fixed: the new site returns real 404s. Just tell the user.
- `gsc-unknown` lists URLs Google knows that the site no longer lists. Ask per URL, highest clicks first: redirect (and to where), or let it 404.

Write the answers to `.atria/<host>/seo-decisions.json`:

```json
{
  "decidedAt": "<ISO time>",
  "issues": {
    "<issue id>": { "choice": "preserve|fix", "reason": "<owner's words, for fixes>", "paths": ["optional subset"] }
  }
}
```

Then run:

```bash
npx -y @hyphnlabs/atria@0.1.1 seo-decide "<site>"
```

This turns each fix into a verification rule with its reason, so the change counts as intended rather than broken.

Add any extra redirects the user chose (for example from `gsc-unknown`) by appending them to a CSV in the redirect-export format (`source,target`), then re-run step 2 with `--redirects`.

## 5. Summarise and offer the next step

Report:
- URLs frozen
- redirects planned
- fixes chosen, with their reasons
- anything decided later or parked

Then offer the next step: `/atria-look <site>` (rebuild templates, with every SEO field applied from this freeze), or stop. Don't start it yourself.
