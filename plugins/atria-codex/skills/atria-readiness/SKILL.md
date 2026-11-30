---
name: atria-readiness
description: Walk through an Atria audit's readiness checklist with the user (GitHub, Cloudflare, DNS, WordPress access, form destinations, email, spam protection, popups, consent, analytics), recording each answer or parking it for later. Run after $atria-audit.
---

<!-- Generated from plugins/atria/skills/readiness/SKILL.md by scripts/build-codex.mjs. Do not edit. -->

> **Paths in this skill.** `<plugin-root>` is the Atria plugin folder, two levels above this SKILL.md; it contains `bin/atria` (needs Node 22+). `<skill-dir>` is the folder that holds this SKILL.md. Use their absolute paths in commands. Wherever this skill says to ask the user, ask in chat and wait for the answer before going on.

# Atria: readiness

Before any migration step runs, make sure the user has everything the audit said they need. Items they don't have yet are **parked**, not skipped: every later step shows them.

## 1. Load the audit

The site is the address the user gave, with any options they added. Read `.atria/<host>/reports/audit.json`, where `<host>` is the site's host (and subfolder path with `/` replaced by `_`, e.g. `example.com_blog`).

If there's no audit, tell the user to run `$atria-audit <site>` first, and stop.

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

Save after each answer, so stopping halfway keeps progress.

## 4. Summarise and offer the next step

Show three lists: **provided or decided**, **parked**, and **still blocking**. Blocking means a parked item that the next step needs: `wp-access` for extraction, and `github` + `cloudflare` for deploy.

Then ask whether to continue to content extraction (`$atria-extract <site>`) or stop here. Don't start the next step yourself.
