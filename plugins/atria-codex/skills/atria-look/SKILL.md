---
name: atria-look
description: Rebuild a WordPress site's look and feel in Astro. Reads the live design from a few pages (fonts, type scale, colours, buttons, spacing, per-section style and screenshots), lets the owner choose faithful (match the current design) or refresh (same brand, cleaner system), plans components from the extracted layout outlines, builds a sample, and compares every section with the original until it matches. Run after $atria-extract and $atria-seo.
---

<!-- Generated from plugins/atria/skills/look/SKILL.md by scripts/build-codex.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md; use its absolute path in commands. `<skill-dir>/scripts/atria.mjs` runs the Atria CLI (needs Node 22+; the first run downloads it from npm, so it needs internet once). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on.

# Atria: rebuild the look and feel

The engine produces a strong first version: tokens, a component per section shape, and each section rebuilt from the old page's own content and columns. **Your job** is the last stretch. Compare each section with the original, refine it, and keep the owner in the loop.

## 1. Check inputs

The site is the address the user gave, with any options they added. You need `.atria/<host>/manifest.json` with an extraction; if it's missing, run `$atria-extract` first. `$atria-seo` should have run too, because the build applies every SEO field from that freeze.

Also read `.atria/<host>/reports/audit.json` (the plan's look step names the sliders, galleries, animations and fonts to rebuild) and `.atria/<host>/readiness.json` if present (for example a parked `media-storage` decision).

## 2. Choose the mode

Ask the user, unless the argument already says:
- **Faithful:** keep the current design. Fonts, colours, spacing, buttons and section styling are matched to the live site.
- **Refresh:** same content, brand colours and fonts on a cleaner, modern system (consistent type scale, generous spacing, soft radii).

## 3. Read the design

Run:

```bash
node "<skill-dir>/scripts/atria.mjs" look "<site>" --mode <mode>
```

If `atria` reports that Node.js is missing or older than 22, or that it could not download the Atria CLI (the first run fetches it from npm, so it needs internet once), tell the user what it said and stop.

By default it reads 3 pages, builder pages first. Use `--only` to pick specific pages.

If it stops because it **needs a headless browser** (Playwright + Chromium), explain that this one-time setup downloads about 150 MB into `~/.atria/runtime` and ask before running the exact command it printed. On yes, run it, then re-run the step.

Then read `.atria/<host>/reports/look.md` and show the owner, briefly:
- fonts and type scale
- palette and primary colour
- button style
- the component list (name, how often it's used, example pages)

Ask whether anything looks wrong, for example a wrong primary colour. Tokens live in `.atria/<host>/design/tokens.json`. Edit that file, never the generated CSS, then continue.

**Parked items:** the report ends with **Parked for later** (from `$atria-readiness`). Tell the owner about any item marked ⛔ (this step can't finish without it) or ⚠️ (this step runs with the fallback shown). If the checklist hasn't been walked yet, the section says so; suggest `$atria-readiness` but don't block on it unless an item is ⛔.


## 4. Build a sample

```bash
node "<skill-dir>/scripts/atria.mjs" build "<site>"
cd .atria/<host>/site && pnpm install && npx astro build && npx astro preview --port 4330
```

Builder pages render section by section, using `src/components/sections/Section.astro` with the data in `src/data/sections/*.json`. Prose pages use the article template.

## 5. Compare and refine, section by section

```bash
node "<skill-dir>/scripts/atria.mjs" look-compare "<site>" --candidate http://localhost:4330
```

Read `reports/look-compare.md`. For each section below about 85% match, open the old and new screenshots and fix the cause:

| Cause | Fix |
|---|---|
| Type scale, colour, spacing or radius | Edit `design/tokens.json`, re-run `atria build`, and rebuild |
| A section's layout or markup (cards, alignment, image sizes) | Edit `src/components/sections/Section.astro`, or add a dedicated component for that role, in the site folder |
| A live list (latest posts, portfolio grids) | Build it as a component that reads the content collection, not as frozen HTML |
| Animations (fade-ins, counters) | Recreate with CSS or IntersectionObserver. Respect `prefers-reduced-motion` |

Components you edit in the site folder survive later `atria build` runs, unless you pass `--reset-template`.

In **refresh** mode, matching pixels isn't the goal. Check that every section's content and order survived and that the result looks consistent.

Show the owner the before/after for the key pages (home, a main page, an article) and ask for approval. Repeat until approved, or until the remaining differences are agreed.

## 6. Then

- Only after approval, offer to build the full site (all pages) the same way.
- The next step is `$atria-features <site>`: forms, popups, newsletter and search.
- Don't start that step yourself.
