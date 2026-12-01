---
name: atria-deploy
description: Put the rebuilt site on a private Cloudflare staging URL, hidden from search engines. Checks everything first (dry-run mode off, secrets kept out of git, GitHub and Cloudflare sign-in, Email Routing, Turnstile), then creates a private GitHub repository and deploys to staging, each only after the owner says yes. Secrets are set by the owner in their own terminal and never shared in chat. Never touches the live site or DNS. Run after /atria:features.
---

<!-- Generated from plugins/atria/skills/deploy/SKILL.md by scripts/build-plugins.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md. The Atria CLI runs through `npx` at the version pinned in the commands below (needs Node 22+; the first run downloads it from npm). Wherever this skill says to ask the user, use the ask_user tool (or ask in chat) and wait for the answer before going on. If nobody can answer, as in a scheduled or unattended run, stop instead of going ahead.

# Atria: deploy to staging

The goal is a staging URL the owner can click through, identical to what will go live, but invisible to Google. The live WordPress site and its DNS are not touched; that is `/atria:launch`.

## Rules

- **Never ask for passwords, API keys or tokens in chat.** The owner signs in with `gh auth login` and `npx wrangler login`, and sets secrets with `npx wrangler secret put` in their own terminal. If they paste a secret anyway, tell them to rotate it.
- **Ask before anything that creates or publishes:** creating the GitHub repository, pushing, `wrangler deploy`. Say exactly what will happen, and get a clear yes for each one.
- **Staging only.** Always use `--env staging`. Never run `wrangler deploy` without it, and never change DNS, routes on the live domain, or the WordPress site.

## 1. Preflight

The site is the address the user gave, with any options they added.

**Before the first command:** this step runs the Atria CLI with `npx -y @hyphnlabs/atria@0.1.1`. Unless the user already agreed earlier in this conversation, tell them that npx downloads the Atria CLI from npm (`@hyphnlabs/atria`, about 800 kB) the first time, and that it needs Node.js 22 or newer. Ask with the ask_user tool whether to go ahead, and stop if they say no.

Run:

```bash
npx -y @hyphnlabs/atria@0.1.1 deploy "<site>"
```

If the command fails because `node` or `npx` is not found, Node.js is older than 22 (check with `node --version`), or npm could not download `@hyphnlabs/atria`, tell the user what it said and stop: Atria needs Node.js 22 or newer (https://nodejs.org) and internet access to the npm registry the first time.

Read `.atria/<host>/reports/deploy.md`. Go through every ⛔ and ⬜ with the owner, including parked readiness items at the end of the report (a parked GitHub or Cloudflare item blocks this step):

| Check | What to do |
|---|---|
| Form dry-run off | `rm .dev.vars` in the site folder. Dry-run mode must never be deployed. |
| Local secrets kept out of git | Re-run `npx -y @hyphnlabs/atria@0.1.1 build <site>`; it refreshes `.gitignore`. |
| GitHub CLI signed in | The owner runs `gh auth login` in their terminal. |
| Cloudflare signed in | The owner runs `npx wrangler login` in the site folder. |
| Staging address | Default: a free `*.workers.dev` URL. Or a subdomain they own on Cloudflare, e.g. `<site>.atria.hyphnlabs.com`. Ask which. |
| Email Routing ready | The owner opens Cloudflare → the domain → Email → Email Routing, turns it on and verifies each destination address (Cloudflare emails a link). You can't check this; ask them to confirm. |
| Turnstile site key | The owner creates a widget (Cloudflare → Turnstile → Add widget) for the staging hostname and the live domain. The **site key** is public and can be shared; the **secret key** is not. |

Record the owner's public answers in `.atria/<host>/deploy.json`:

```json
{ "stagingDomain": "example-com.atria.hyphnlabs.com", "turnstileSiteKey": "0x4AAA…", "repo": "owner/example-com-site" }
```

Leave `stagingDomain` out for workers.dev. If you changed `deploy.json`, run `npx -y @hyphnlabs/atria@0.1.1 build <site>` again so the build picks it up. Then re-run the preflight until only the steps below are left.

## 2. Build and dry run

This runs `pnpm install`, which downloads the site's dependencies from npm (Astro, Wrangler, Tailwind CSS and Pagefind, with their own dependencies) into `.atria/<host>/site`. Unless the user already agreed in this conversation, say so and ask with the ask_user tool before running it.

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

Offer `/atria:verify <site>`. It compares staging with the frozen baseline: every URL, title, canonical and redirect. Don't start it yourself.
