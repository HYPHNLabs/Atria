---
name: atria-audit
description: Audit a WordPress site for migration to Astro on Cloudflare. Reports what is on the site, what is missing or at risk, what the migration will take, and a readiness checklist, then asks whether to stop or continue. Read-only.
argument-hint: "<site-url>"
disable-model-invocation: true
---

<!-- Generated from plugins/atria/skills/audit/SKILL.md by scripts/build-plugins.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md. The Atria CLI runs through `npx` at the version pinned in the commands below (needs Node 22+; the first run downloads it from npm). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on. If nobody can answer, as in a scheduled or unattended run, stop instead of going ahead.

# Atria: migration audit

You are running the first step of an Atria migration. The audit is **read-only**: it reads a small sample of pages (5–15) from the public site and changes nothing.

## 1. Get the site

The site is the address the user gave, with any options they added. If they gave none, ask the user for their WordPress site's address and stop until they answer. Accept bare domains (`example.com`) and subfolder installs (`example.com/blog`).

Only audit a site the user owns or manages, or has permission to audit. If they say it belongs to someone else without permission, stop.

## 2. Run the audit

**Before the first command:** this step runs the Atria CLI with `npx -y @hyphnlabs/atria@0.1.1`. Unless the user already agreed earlier in this conversation, tell them that npx downloads the Atria CLI from npm (`@hyphnlabs/atria`, about 800 kB) the first time, and that it needs Node.js 22 or newer. Ask the user whether to go ahead, and stop if they say no.

Run:

```bash
npx -y @hyphnlabs/atria@0.1.1 audit "<site>"
```

It prints progress, then where the report was written: `.atria/<host>/reports/audit.md` (plus `.html` and `.json`) in the current folder. Then read `.atria/<host>/reports/audit.json`.

If the command fails because `node` or `npx` is not found, Node.js is older than 22 (check with `node --version`), or npm could not download `@hyphnlabs/atria`, tell the user what it said and stop: Atria needs Node.js 22 or newer (https://nodejs.org) and internet access to the npm registry the first time.

If it stops because **robots.txt asks crawlers not to read the site**, explain that Atria respects robots.txt. Ask the user whether this is their own site, hidden on purpose (for example WordPress's "Discourage search engines" setting, or a site still in progress). Only if they confirm, re-run with `--ignore-robots`; the choice is remembered for later steps. Otherwise stop. Pages that robots.txt disallows on an otherwise open site are left out and listed in the findings.

## 3. Report back in chat

Write a short summary. Don't paste the whole report. Use the data in `audit.json` and nothing else; never invent numbers.

1. **One line on fit:** `milestone` (M1 = ready now; M2 = content site, pages now and CMS later; M3 = store, waitlisted; refer = not a migration), `complexity.level` and `estimate` hours.
2. **What is there:**
   - WordPress version, theme, `extractPlaybook` (the builder used)
   - content counts
   - the important `features`: forms, popups, newsletter, search, store/membership, multilingual
   - for each feature, what it becomes on Astro
3. **At risk:** any `findings` with severity `block` or `high`, and the top SEO issues.
4. **Readiness:** count of `ready`, `needed` and `decide` items, then list the `needed` and `decide` items by label.
5. Where the full report is (`audit.html` opens in a browser).

If `milestone` is `refer`, explain why, using the blocking finding. Don't offer to continue, except with a human-assisted review.

## 4. Ask what to do next

Ask the user to pick one of these options:

- **Stop here:** keep the report. Nothing has changed on the site.
- **Continue to readiness:** go through the checklist (`/atria-readiness <site>`).
- **Explain an item:** go into one part of the report in more detail.

Do not start any migration step yourself. Each later step is a separate skill the user chooses to run.
