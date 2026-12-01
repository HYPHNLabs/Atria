---
name: atria-launch
description: A step-by-step go-live guide for the owner, written for their site. It covers connecting the GitHub repository to Cloudflare (with the exact field values), secrets, adding the domain, switching DNS, telling Google about the sitemaps, a 30-day watch plan, and how to roll back. Atria changes nothing itself; the owner follows the guide and the assistant answers questions and checks the result. Run after /atria-verify passes.
argument-hint: "<site-url>"
disable-model-invocation: true
---

<!-- Generated from plugins/atria/skills/launch/SKILL.md by scripts/build-plugins.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md. The Atria CLI runs through `npx` at the version pinned in the commands below (needs Node 22+; the first run downloads it from npm). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on. If nobody can answer, as in a scheduled or unattended run, stop instead of going ahead.

# Atria: launch

Going live is the owner's move. This skill gives them a guide written for their site and stays with them while they follow it. **Never change DNS, Cloudflare settings or Search Console yourself**, even if asked to "just do it". Explain the step instead.

## 1. Write the guide

The site is the address the user gave, with any options they added.

**Before the first command:** this step runs the Atria CLI with `npx -y @hyphnlabs/atria@0.1.1`. Unless the user already agreed earlier in this conversation, tell them that npx downloads the Atria CLI from npm (`@hyphnlabs/atria`, about 800 kB) the first time, and that it needs Node.js 22 or newer. Ask the user whether to go ahead, and stop if they say no.

Run:

```bash
npx -y @hyphnlabs/atria@0.1.1 launch "<site>"
```

If the command fails because `node` or `npx` is not found, Node.js is older than 22 (check with `node --version`), or npm could not download `@hyphnlabs/atria`, tell the user what it said and stop: Atria needs Node.js 22 or newer (https://nodejs.org) and internet access to the npm registry the first time.

It writes `.atria/<host>/reports/launch.md` and `.html`, filled in with the Worker name, repository, secrets, sitemaps, and whether the domain is already on Cloudflare.

Read it. If the "Before you start" checklist shows verification has not passed, say so plainly and suggest `/atria-verify` first. Don't block the owner if they choose to go ahead anyway.

**Parked items:** the report ends with **Parked for later** (from `/atria-readiness`). Tell the owner about any item marked ⛔ (this step can't finish without it) or ⚠️ (this step runs with the fallback shown). If the checklist hasn't been walked yet, the section says so; suggest `/atria-readiness` but don't block on it unless an item is ⛔.

## 2. Walk through it

Give the owner the HTML guide's path. It reads best in a browser. Then summarise the seven steps in a few lines:

1. Connect the GitHub repository to Cloudflare (Workers & Pages → Create application → GitHub).
2. Add the secrets and check email.
3. Put the domain on Cloudflare (skipped if it already is).
4. Go live: swap the DNS record for the Worker's custom domain.
5. Check in the first hour.
6. Tell Google (submit the sitemaps).
7. Watch for 30 days.

Answer questions as they go. Every registrar and DNS screen looks a little different: describe what to look for (the record type, name and value), not exact buttons you can't see.

## 3. After they switch

When the owner says the domain points at the new site:

```bash
curl -sI https://<domain>/ | head -5
npx -y @hyphnlabs/atria@0.1.1 verify "<site>" --candidate "https://<domain>" --md
```

The response should come from Cloudflare with no `X-Robots-Tag: noindex`. Verification now runs in live mode: robots.txt must allow crawling and canonicals must use the live domain. If anything blocks, explain it and the rollback in the guide ("If something goes wrong"), and let the owner decide.

## 4. The 30 days

Remind the owner of the watch table (day 1, 3, 7, 14, 30) and that WordPress hosting stays until day 30. Offer to re-run `/atria-verify` against the live domain on day 3.
