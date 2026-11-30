---
name: atria-extract
description: Extract a WordPress site's content for migration (pages, posts, custom types, media, menus, forms, brand) with a playbook per page builder (WPBakery, Elementor, Divi/Bricks, block theme, classic theme), plus a layout outline of every page. Starts with a small sample, then the whole site only if the user approves. Run after $atria-audit (and ideally $atria-readiness).
---

<!-- Generated from plugins/atria/skills/extract/SKILL.md by scripts/build-codex.mjs. Do not edit. -->

> **Paths in this skill.** `<skill-dir>` is the folder that holds this SKILL.md; use its absolute path in commands. `<skill-dir>/scripts/atria.mjs` runs the Atria CLI (needs Node 22+; the first run downloads it from npm, so it needs internet once). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on.

# Atria: extract content

Pull the site's content into the migration manifest. **Always sample first, then do the full run only after the user says yes.**

## 1. Check what we have

The site is the address the user gave, with any options they added. Read these files:
- `.atria/<host>/reports/audit.json`. If it's missing, tell the user to run `$atria-audit` first and stop.
- `.atria/<host>/readiness.json`, if it exists.

From the audit, note:
- `extractPlaybook` and the per-page builders in `sample[].builders`
- `tech.restApi`
- the content counts

From readiness, note the `wp-access` answer:
- If a **WXR export** path was given, pass `--wxr <path>`. It adds drafts, private pages and builder data.
- If it's **parked** and REST is closed, or the site uses Elementor/WPBakery, warn the user that layouts and unpublished content will be incomplete, and ask whether to continue.

## 2. Read the playbook

For each playbook the site uses, read its reference file in `<skill-dir>/references/`:

| Builder | Reference |
|---|---|
| WPBakery or Uncode | `wpbakery.md` |
| Elementor | `elementor.md` |
| Divi or Bricks | `divi-bricks.md` |
| Block editor / block theme | `blocks.md` |
| No builder | `classic.md` |

Follow its checks in step 4.

## 3. Sample run

Run:

```bash
node "<skill-dir>/scripts/atria.mjs" extract "<site>" --limit 6 [--wxr <path>]
```

If `atria` reports that Node.js is missing or older than 22, or that it could not download the Atria CLI (the first run fetches it from npm, so it needs internet once), tell the user what it said and stop.

`--limit 6` takes the audit's sample pages first, so every template and builder is covered. Use `--only /path/,/other/` to target specific pages.

Then read `.atria/<host>/reports/extract.md` and open two or three of the Markdown files in `.atria/<host>/content/`.

## 4. Review the sample against the playbook

Check each of the following and report what you find in plain words. Don't paste whole files.

- **Content complete:** compare the extracted text with what the page shows. Missing sections usually mean JavaScript-rendered content or widgets the playbook flags.
- **No theme chrome:** no header, footer, sidebar, cookie text or "related posts" in the body.
- **No duplicates:** builders keep desktop and mobile copies of some blocks.
- **Images:** they point to `/wp-content/uploads/...`, and alt text is kept.
- **Forms:** each form is replaced by a `<!-- atria:form form-N -->` marker and listed in the manifest with its provider.
- **Layout outline:** the page's sections and roles (hero, columns, gallery, cta, form…) look right. The look step rebuilds from this.

If something is wrong, explain it and what it means for the migration. Don't edit the engine's output by hand.

**Parked items:** the report ends with **Parked for later** (from `$atria-readiness`). Tell the owner about any item marked ⛔ (this step can't finish without it) or ⚠️ (this step runs with the fallback shown). If the checklist hasn't been walked yet, the section says so; suggest `$atria-readiness` but don't block on it unless an item is ⛔.

## 5. Full run, only with the user's approval

Ask the user:
- **Extract everything:** all `<total>` URLs and the media library.
- **Stop here:** the sample is enough for now.
- **Change scope:** pick types or paths.

Then run without `--limit` (or with the chosen `--only`). Summarise from `extract.md`:
- entries by type, playbook and source
- media count
- forms and menus
- anything in "Needs a look"

## 6. Next step

Offer `$atria-seo <site>` (freeze and preserve SEO) or stop. Don't start it yourself.
