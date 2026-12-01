---
name: atria-readiness
description: Walk through an Atria audit's readiness checklist with the user (GitHub, Cloudflare, DNS, WordPress access, form destinations, email, spam protection, popups, consent, analytics), recording each answer or parking it for later. Run after /atria-audit.
argument-hint: "<site-url>"
disable-model-invocation: true
---

<!-- Generated from plugins/atria/skills/readiness/SKILL.md by scripts/build-plugins.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md. The Atria CLI runs through `npx` at the version pinned in the commands below (needs Node 22+; the first run downloads it from npm). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on. If nobody can answer, as in a scheduled or unattended run, stop instead of going ahead.

# Atria: readiness

Before any migration step runs, make sure the user has everything the audit said they need. Items they don't have yet are **parked**, not skipped: every later step shows them.

## 1. Load the audit

The site is the address the user gave, with any options they added. Read `.atria/<host>/reports/audit.json`, where `<host>` is the site's host (and subfolder path with `/` replaced by `_`, e.g. `example.com_blog`).

If there's no audit, tell the user to run `/atria-audit <site>` first, and stop.

If `.atria/<host>/readiness.json` already exists, read it and continue from the items still open.

## 2. Go through the items

Take `audit.readiness` in order. Skip items with status `ready` or `optional`, but list them once at the start so the user sees them.

For each `needed` or `decide` item:
- Show its `label`, `why` and `detected` value in one or two lines.
- Ask the user. Always include a **"Park for later"** option.

How to handle each kind of item:

| Item | Options / checks |
|---|---|
| `github` | Check `gh auth status`. Options: use an existing repo (ask for owner/name), create a new private repo during deploy, or park. Don't create anything now. |
| `cloudflare` | Check `wrangler whoami` if wrangler is installed. Options: logged in already, will log in with `wrangler login` before deploy, or park. |
| `dns` | Confirm who controls DNS (the audit shows the provider). Record whether they can change records or move nameservers. |
| `wp-access` | Options: WXR export file (ask for its path), application password (they keep it in `.atria/<host>/.env`, never in chat), public data only, or park. |
| `form-destination` | Ask which email address receives each form. |
| `email-service` | Cloudflare Email Routing (default) or Resend. |
| `turnstile` | Create during deploy with the Cloudflare token, or park. |
| `popup-rules`, `comments-decision`, `consent-decision` | Use the choices given in the item's `ask` text. |
| `newsletter-provider`, `analytics-ids` | Confirm what was detected (keep, change or drop). |
| `subscriber-export` | Will they export subscribers (CSV) and which provider will receive them, or park. |
| `redirect-export` | Path to the redirect plugin's CSV export (used by `/atria-seo --redirects`), or park. |
| `search-console` | Path to the Search Console Pages export CSV (used by `/atria-seo --gsc`), whether they keep access for after launch, or park. |
| `media-storage` | Approve R2 for a very large media library, keep files in the site, or park. |
| `provider-access` | Only if hosted form fields will change: who has access to the form provider. |

**Never ask the user to paste passwords, API keys or tokens into the chat.** For secrets, record only where they will live, for example `wrangler login`, `gh auth login`, or a git-ignored `.atria/<host>/.env`, and that the user will provide them there.

## 3. Save the answers

Write `.atria/<host>/readiness.json`:

```json
{
  "site": "<origin>",
  "updatedAt": "<ISO time>",
  "items": {
    "<id>": { "status": "provided|decided|parked|not-needed", "answer": "<short answer, no secrets>", "note": "<optional>" }
  }
}
```

Save after each answer, so stopping halfway keeps progress. Use `not-needed` for an item the owner says doesn't apply.

**Before the first command:** this step runs the Atria CLI with `npx -y @hyphnlabs/atria@0.1.1`. Unless the user already agreed earlier in this conversation, tell them that npx downloads the Atria CLI from npm (`@hyphnlabs/atria`, about 800 kB) the first time, and that it needs Node.js 22 or newer. Ask the user whether to go ahead, and stop if they say no.

When the walk is done (or the user stops), record it in the migration manifest:

```bash
npx -y @hyphnlabs/atria@0.1.1 readiness "<site>"
```

If the command fails because `node` or `npx` is not found, Node.js is older than 22 (check with `node --version`), or npm could not download `@hyphnlabs/atria`, tell the user what it said and stop: Atria needs Node.js 22 or newer (https://nodejs.org) and internet access to the npm registry the first time.

This checks the file, copies the answers and parked items into `.atria/<host>/manifest.json`, and writes `.atria/<host>/reports/readiness.md`. Every later step re-reads it, and every later report ends with a **Parked for later** section. If it reports that an answer looked like a password, key or token, the answer was not recorded: remove it from `readiness.json`, tell the user to rotate that secret, and run the command again. If it says the file doesn't match the expected shape, fix the JSON and re-run.

## 4. Summarise and offer the next step

Summarise `reports/readiness.md`: **provided or decided**, **parked** (with what happens meanwhile), and **still blocking**. Blocking means a parked or unanswered item a step can't finish without: `github` + `cloudflare` for deploy, `dns` for launch, and `wp-access` for extraction when the REST API is closed.

Then ask whether to continue to content extraction (`/atria-extract <site>`) or stop here. Don't start the next step yourself.
