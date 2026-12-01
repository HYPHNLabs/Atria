---
name: atria-verify
description: Prove the new site matches the old one before launch. Compares the staging site, URL by URL, with the search footprint frozen in /atria-seo. Checks status codes, redirects, titles, descriptions, canonicals, structured data, internal links, images, content, sitemaps, feeds and 404s, and gives a migration confidence score out of 100. Every difference is either fixed or approved by the owner with a reason. Run after /atria-deploy.
argument-hint: "<site-url> [staging-url]"
disable-model-invocation: true
---

<!-- Generated from plugins/atria/skills/verify/SKILL.md by scripts/build-plugins.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md. The Atria CLI runs through `npx` at the version pinned in the commands below (needs Node 22+; the first run downloads it from npm). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on. If nobody can answer, as in a scheduled or unattended run, stop instead of going ahead.

# Atria: verify

The report is the proof the owner (or their client) gets: nothing changed by accident. A difference is never hidden. It is fixed, or approved with a reason that shows in the report.

## 1. Run

Arguments: the site address the user gave (with any options they added). The staging URL is the second argument, or `stagingUrl` in `.atria/<host>/deploy.json`. Before a staging deploy, a local `npx wrangler dev --env staging` in the site folder (`http://127.0.0.1:8787`) works too; pass `--staging` for it.

**Before the first command:** this step runs the Atria CLI with `npx -y @hyphnlabs/atria@0.1.1`. Unless the user already agreed earlier in this conversation, tell them that npx downloads the Atria CLI from npm (`@hyphnlabs/atria`, about 800 kB) the first time, and that it needs Node.js 22 or newer. Ask the user whether to go ahead, and stop if they say no.

```bash
npx -y @hyphnlabs/atria@0.1.1 verify "<site>" --candidate "<staging-url>" --md
```

If the command fails because `node` or `npx` is not found, Node.js is older than 22 (check with `node --version`), or npm could not download `@hyphnlabs/atria`, tell the user what it said and stop: Atria needs Node.js 22 or newer (https://nodejs.org) and internet access to the npm registry the first time.

The recorded staging URL is checked in staging mode automatically: its noindex header and blocking robots.txt are expected, and their absence is a failure. Add `--no-screenshots` for a quick re-run after small fixes. The URLs checked are the ones frozen by `/atria-seo` (a sample if it was scoped).

If it says there is no baseline, run `/atria-seo <site>` first.

## 2. Explain the result

Read `.atria/<host>/reports/verify.md` and tell the owner, in plain words:
- the score and the verdict (ready, nothing blocking but below 95, or not ready)
- what blocks launch, grouped by kind (the report gives the likely fix for each kind)
- the warnings, briefly

**Parked items:** the report ends with **Parked for later** (from `/atria-readiness`). Tell the owner about any item marked ⛔ (this step can't finish without it) or ⚠️ (this step runs with the fallback shown). If the checklist hasn't been walked yet, the section says so; suggest `/atria-readiness` but don't block on it unless an item is ⛔.

The HTML report (path in the output) has the full per-URL table and screenshot diffs. Point the owner to it.

## 3. Fix or approve each difference

Go through the blocking groups first, one at a time. For each, ask the owner:

- **Fix** (default when the old behaviour was right). Typical fixes:
  - missing page → `npx -y @hyphnlabs/atria@0.1.1 extract <site> --only <path>`, then `npx -y @hyphnlabs/atria@0.1.1 build <site>`
  - missing images → `npx -y @hyphnlabs/atria@0.1.1 build <site>` without `--no-uploads`
  - title, meta, canonical or heading → the content file or the component that renders it
  - redirects → `seo.json` decisions, then rebuild
- **Approve** (the change is intended, e.g. a dropped page, a merged heading, a cleaned-up title). Add a rule to `.atria/<host>/allowlist.json` with the owner's reason in their words:

```json
{ "id": "drop-old-landing", "path": "/the-clarity-playbook/", "kind": "page-missing", "reason": "Old campaign page, retired on purpose" }
```

`path`, `kind` and `key` accept `*` wildcards and lists. Keep rules narrow: one intention per rule, never `"kind": "*"`. Approving `staging-indexable`, `robots-txt`, `canonical-host` or `soft-404` is not allowed; these must be fixed.

## 4. Redeploy and re-run

After fixes, in the site folder: `pnpm build`, then redeploy staging. Ask first: "Redeploy staging with these fixes?" On yes:

```bash
npx wrangler deploy --env staging
```

Run step 1 again. Repeat until there are **no blocking differences** and the score is **95 or more**, or the owner explicitly accepts a lower score (say what that means for launch).

## 5. Next step

When it passes, offer `/atria-launch <site>`. It writes a go-live guide for this site that the owner follows; Atria changes nothing itself. Don't start it yourself.
