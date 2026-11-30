---
name: atria-deploy
description: Put the rebuilt site on a private Cloudflare staging URL, hidden from search engines. Checks everything first (dry-run mode off, secrets kept out of git, GitHub and Cloudflare sign-in, Email Routing, Turnstile), then creates a private GitHub repository and deploys to staging, each only after the owner says yes. Secrets are set by the owner in their own terminal and never shared in chat. Never touches the live site or DNS. Run after $atria-features.
---

<!-- Generated from plugins/atria/skills/deploy/SKILL.md by scripts/build-codex.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md; use its absolute path in commands. `<skill-dir>/scripts/atria.mjs` runs the Atria CLI (needs Node 22+; the first run downloads it from npm, so it needs internet once). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on.

# Atria: deploy to staging

The goal is a staging URL the owner can click through, identical to what will go live, but invisible to Google. The live WordPress site and its DNS are not touched; that is `$atria-launch`.

## Rules

- **Never ask for passwords, API keys or tokens in chat.** The owner signs in with `gh auth login` and `npx wrangler login`, and sets secrets with `npx wrangler secret put` in their own terminal. If they paste a secret anyway, tell them to rotate it.
- **Ask before anything that creates or publishes:** creating the GitHub repository, pushing, `wrangler deploy`. Say exactly what will happen, and get a clear yes for each one.
- **Staging only.** Always use `--env staging`. Never run `wrangler deploy` without it, and never change DNS, routes on the live domain, or the WordPress site.

## 1. Preflight

The site is the address the user gave, with any options they added. Run:

```bash
node "<skill-dir>/scripts/atria.mjs" deploy "<site>"
```

If `atria` reports that Node.js is missing or older than 22, or that it could not download the Atria CLI (the first run fetches it from npm, so it needs internet once), tell the user what it said and stop.

Read `.atria/<host>/reports/deploy.md`. Go through every ⛔ and ⬜ with the owner, including parked readiness items at the end of the report (a parked GitHub or Cloudflare item blocks this step):

| Check | What to do |
|---|---|
| Form dry-run off | `rm .dev.vars` in the site folder. Dry-run mode must never be deployed. |
| Local secrets kept out of git | Re-run `atria build <site>`; it refreshes `.gitignore`. |
| GitHub CLI signed in | The owner runs `gh auth login` in their terminal. |
| Cloudflare signed in | The owner runs `npx wrangler login` in the site folder. |
| Staging address | Default: a free `*.workers.dev` URL. Or a subdomain they own on Cloudflare, e.g. `<site>.atria.hyphnlabs.com`. Ask which. |
| Email Routing ready | The owner opens Cloudflare → the domain → Email → Email Routing, turns it on and verifies each destination address (Cloudflare emails a link). You can't check this; ask them to confirm. |
| Turnstile site key | The owner creates a widget (Cloudflare → Turnstile → Add widget) for the staging hostname and the live domain. The **site key** is public and can be shared; the **secret key** is not. |

Record the owner's public answers in `.atria/<host>/deploy.json`:

```json
{ "stagingDomain": "example-com.atria.hyphnlabs.com", "turnstileSiteKey": "0x4AAA…", "repo": "owner/example-com-site" }
```

Leave `stagingDomain` out for workers.dev. If you changed `deploy.json`, run `atria build <site>` again so the build picks it up. Then re-run the preflight until only the steps below are left.

## 2. Build and dry run

In `.atria/<host>/site`:

```bash
pnpm install && pnpm build
npx wrangler deploy --env staging --dry-run
```

The dry run bundles everything and uploads nothing. Check that it lists `env.STAGING ("1")` and the expected bindings (`SEND_EMAIL`, `FORM_ROUTES`).

## 3. Repository (ask first)

Ask: "Create a **private** GitHub repository `<repo>` with the site's code and push it?" On yes:

```bash
git init -b main && git add -A && git commit -m "Atria: migrated site" && gh repo create <repo> --private --source . --push
```

Check `git status` beforehand: `.dev.vars`, `.env` and `node_modules` must not be staged.

## 4. Deploy staging (ask first)

Ask: "Deploy to staging at <address>? It will be public but marked noindex. The live site is not changed." On yes:

```bash
npx wrangler deploy --env staging
```

Then the owner sets the secrets the report lists, in their own terminal:

```bash
npx wrangler secret put TURNSTILE_SECRET_KEY --env staging
npx wrangler secret put RESEND_API_KEY --env staging   # only if Resend was chosen
```

## 5. Check staging

With the staging URL from the deploy output:

| Check | Command |
|---|---|
| Hidden from search | `curl -sI <staging>/` shows `X-Robots-Tag: noindex, nofollow`; `curl -s <staging>/robots.txt` shows `Disallow: /` |
| Old search links | `curl -sI '<staging>/?s=test'` returns 301 to `/search/?q=test` |
| Pages | The home page and two inner pages load |
| Forms | Ask the owner to send **one** real test message from the staging site and confirm it reached the inbox |

Write `stagingUrl` and `deployedAt` into `deploy.json`, then re-run the preflight so the report records them.

## 6. Next step

Offer `$atria-verify <site>`. It compares staging with the frozen baseline: every URL, title, canonical and redirect. Don't start it yourself.
