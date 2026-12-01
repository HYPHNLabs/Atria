---
name: atria-look
description: Rebuild a WordPress site's look and feel in Astro. Reads the live design from a few pages (fonts, type scale, colours, buttons, spacing, per-section style and screenshots), lets the owner choose faithful (match the current design) or refresh (same brand, cleaner system), plans components from the extracted layout outlines, builds a sample, and compares every section with the original until it matches. Run after /atria:extract and /atria:seo.
---

<!-- Generated from plugins/atria/skills/look/SKILL.md by scripts/build-plugins.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md. The Atria CLI runs through `npx` at the version pinned in the commands below (needs Node 22+; the first run downloads it from npm). Wherever this skill says to ask the user, use the ask_user tool (or ask in chat) and wait for the answer before going on. If nobody can answer, as in a scheduled or unattended run, stop instead of going ahead.

# Atria: rebuild the look and feel

The engine produces a strong first version: tokens, a component per section shape, and each section rebuilt from the old page's own content and columns. **Your job** is the last stretch. Compare each section with the original, refine it, and keep the owner in the loop.

## 1. Check inputs

The site is the address the user gave, with any options they added. You need `.atria/<host>/manifest.json` with an extraction; if it's missing, run `/atria:extract` first. `/atria:seo` should have run too, because the build applies every SEO field from that freeze.

Also read `.atria/<host>/reports/audit.json` (the plan's look step names the sliders, galleries, animations and fonts to rebuild) and `.atria/<host>/readiness.json` if present (for example a parked `media-storage` decision).

## 2. Choose the mode

Ask with the ask_user tool, unless the argument already says:
- **Faithful:** keep the current design. Fonts, colours, spacing, buttons and section styling are matched to the live site.
- **Refresh:** same content, brand colours and fonts on a cleaner, modern system (consistent type scale, generous spacing, soft radii).

## 3. Read the design

**Before the first command:** this step runs the Atria CLI with `npx -y @hyphnlabs/atria@0.1.1`. Unless the user already agreed earlier in this conversation, tell them that npx downloads the Atria CLI from npm (`@hyphnlabs/atria`, about 800 kB) the first time, and that it needs Node.js 22 or newer. Ask with the ask_user tool whether to go ahead, and stop if they say no.

Run:

```bash
npx -y @hyphnlabs/atria@0.1.1 look "<site>" --mode <mode>
```

If the command fails because `node` or `npx` is not found, Node.js is older than 22 (check with `node --version`), or npm could not download `@hyphnlabs/atria`, tell the user what it said and stop: Atria needs Node.js 22 or newer (https://nodejs.org) and internet access to the npm registry the first time.

By default it reads 3 pages, builder pages first. Use `--only` to pick specific pages.

If it stops because it **needs a headless browser** (Playwright + Chromium), explain that this one-time setup downloads about 150 MB into `~/.atria/runtime` and ask with the ask_user tool before running the exact command it printed. On yes, run it, then re-run the step.

Then read `.atria/<host>/reports/look.md` and show the owner, briefly:
- fonts and type scale
- palette and primary colour
- button style
- the component list (name, how often it's used, example pages)

Ask whether anything looks wrong, for example a wrong primary colour. Tokens live in `.atria/<host>/design/tokens.json`. Edit that file, never the generated CSS, then continue.

**Parked items:** the report ends with **Parked for later** (from `/atria:readiness`). Tell the owner about any item marked ⛔ (this step can't finish without it) or ⚠️ (this step runs with the fallback shown). If the checklist hasn't been walked yet, the section says so; suggest `/atria:readiness` but don't block on it unless an item is ⛔.


## 4. Build a sample

This runs `pnpm install`, which downloads the site's dependencies from npm (Astro, Wrangler, Tailwind CSS and Pagefind, with their own dependencies) into `.atria/<host>/site`. Unless the user already agreed in this conversation, say so and ask with the ask_user tool before running it.

```bash
npx -y @hyphnlabs/atria@0.1.1 build "<site>"
cd .atria/<host>/site && pnpm install && npx astro build && npx astro preview --port 4330
```

Builder pages render section by section, using `src/components/sections/Section.astro` with the data in `src/data/sections/*.json`. Prose pages use the article template.

## 5. Compare and refine, section by section

```bash
npx -y @hyphnlabs/atria@0.1.1 look-compare "<site>" --candidate http://localhost:4330
```

Read `reports/look-compare.md`. For each section below about 85% match, open the old and new screenshots and fix the cause:

| Cause | Fix |
|---|---|
| Type scale, colour, spacing or radius | Edit `design/tokens.json`, re-run `npx -y @hyphnlabs/atria@0.1.1 build`, and rebuild |
| A section's layout or markup (cards, alignment, image sizes) | Edit `src/components/sections/Section.astro`, or add a dedicated component for that role, in the site folder |
| A live list (latest posts, portfolio grids) | Build it as a component that reads the content collection, not as frozen HTML |
| Animations (fade-ins, counters) | Recreate with CSS or IntersectionObserver. Respect `prefers-reduced-motion` |

Components you edit in the site folder survive later `npx -y @hyphnlabs/atria@0.1.1 build` runs, unless you pass `--reset-template`.

In **refresh** mode, matching pixels isn't the goal. Check that every section's content and order survived and that the result looks consistent.

Show the owner the before/after for the key pages (home, a main page, an article) and ask for approval. Repeat until approved, or until the remaining differences are agreed.

## 6. Then

- Only after approval, offer to build the full site (all pages) the same way.
- The next step is `/atria:features <site>`: forms, popups, newsletter and search.
- Don't start that step yourself.
