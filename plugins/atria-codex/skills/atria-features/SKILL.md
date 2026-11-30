---
name: atria-features
description: Rebuild a WordPress site's interactive features for Astro on Cloudflare. Covers contact forms (a Cloudflare Worker with Turnstile spam protection, sending email via Email Routing or Resend), newsletter forms (kept posting to Kit, Mailchimp and similar), popups (same triggers and frequency, keeping the provider's script or rebuilding them), static site search (Pagefind, with old ?s= links redirected), and analytics with a cookie consent banner. Settles every open question with the owner and tests it all with a dry run. Run after $atria-look.
---

<!-- Generated from plugins/atria/skills/features/SKILL.md by scripts/build-codex.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md; use its absolute path in commands. `<skill-dir>/scripts/atria.mjs` runs the Atria CLI (needs Node 22+; the first run downloads it from npm, so it needs internet once). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on.

# Atria: rebuild features

Everything that *does* something on the old site must keep working on the new one, or be dropped knowingly. Nothing is left silently broken.

## 1. Plan

The site is the address the user gave, with any options they added. Run:

```bash
node "<skill-dir>/scripts/atria.mjs" features "<site>"
```

If `atria` reports that Node.js is missing or older than 22, or that it could not download the Atria CLI (the first run fetches it from npm, so it needs internet once), tell the user what it said and stop.

Read `.atria/<host>/reports/features.md` and summarise it for the owner:
- **Forms:** which ones keep posting to their provider, and which need the site's Worker.
- **Popups:** what each one says, when it appears (after N seconds, on scroll, on exit) and how often.
- **Search:** on or off.
- **Tracking tags:** which ones, and whether a consent banner is needed.
- **Embeds** that carry over unchanged.

**Parked items:** the report ends with **Parked for later** (from `$atria-readiness`). Tell the owner about any item marked ⛔ (this step can't finish without it) or ⚠️ (this step runs with the fallback shown). If the checklist hasn't been walked yet, the section says so; suggest `$atria-readiness` but don't block on it unless an item is ⛔.

## 2. Settle the open questions

The report's "Still needed from you" lists them. Ask the user, one topic at a time:

| Topic | Question |
|---|---|
| Form destinations | Which email receives each Worker form? Use real addresses the owner gives you. |
| Delivery | Cloudflare Email Routing (default: free; the destination address must be verified in Email Routing) or Resend (they create an API key and keep it as a Worker secret). |
| Spam protection | Cloudflare Turnstile (recommended). The keys are created later, during deploy. |
| Popups | For each: **keep** (the provider's own script, identical behaviour), **rebuild** (a lightweight dialog with the same message, form and triggers), or **drop**. |
| Search | Keep site search? Default: yes if the old site had it. |
| Consent | If tags that set cookies remain: show a banner (needed for UK/EU visitors), or drop those tags. Cloudflare Web Analytics is cookieless and needs no banner. |

Write the answers to `.atria/<host>/features-decisions.json`:

```json
{
  "forms": { "<form id>": { "destination": "inbox@example.com" }, "<form id>": { "drop": true } },
  "delivery": { "service": "email-routing", "from": "forms@<their domain>" },
  "turnstile": true,
  "popups": { "<popup id>": "keep-script" },
  "search": true,
  "consent": "banner",
  "analytics": { "drop": [] }
}
```

Re-run step 1 until "Still needed from you" is empty, or the remaining items are explicitly parked.

**Never ask for API keys, tokens or passwords in chat.** Secrets are set later as Worker secrets during deploy (`wrangler secret put …`).

## 3. Build and test, with nothing sent

```bash
node "<skill-dir>/scripts/atria.mjs" build "<site>"
cd .atria/<host>/site && printf 'FORM_DRY_RUN=1\n' > .dev.vars && pnpm install && pnpm build && npx wrangler dev --port 8787
```

Then check each of these:

| Feature | How to check |
|---|---|
| Each Worker form | `curl -X POST -H 'accept: application/json' -F 'email=test@example.com' -F 'message=Test' http://127.0.0.1:8787/api/forms/<id>`. It must return `dryRun: true` with the right `to`. No email is sent. |
| Old search links | `curl -I 'http://127.0.0.1:8787/?s=test'` must 301 to `/search/?q=test`. Search the page for a word the site contains. |
| Popups | Open the page in a browser. Each should appear on its trigger (clear `localStorage` first) and close with × or Escape. |
| Consent | The banner appears on first visit. GA tags stay denied until "Accept". |
| External forms (Kit, Mailchimp…) | They still point at the provider's URL. |

Report the results plainly. Delete `.dev.vars` when done, because dry-run mode must never reach production.

## 4. Next step

Offer `$atria-deploy <site>`: the GitHub repository, then a Cloudflare staging deploy where secrets and Turnstile keys get set. Don't start it yourself.
