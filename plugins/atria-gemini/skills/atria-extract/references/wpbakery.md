# Playbook: WPBakery (including Uncode, Impreza, The7 and other themes built on it)

## Where the content is
- **REST API** `content.rendered` returns **raw shortcodes** (`[vc_row][vc_column]…`) for builder pages. They are unusable as content.
- **The rendered page** is the source of truth. Atria reads the page's content area (`article` / `.post-content`) and drops theme chrome.
- **Export (WXR):** `content:encoded` holds the raw shortcodes. They're useful to confirm structure and attributes (row heights, background images), but they aren't content.
- **Posts** that don't use the builder come cleanly from REST (playbook `classic`).

## Structure the outline reads
| Element | Selector |
|---|---|
| Sections | `.vc_row`, `.vc_section`, `.row-container` (Uncode) |
| Columns | `.wpb_column`, `.vc_column_container`, `.column_parent` |
| Widgets | `wpb_text_column`, `vc_single_image`, `vc_btn3`, `vc_tta-*` (tabs/accordions), `uncode-*` (Uncode modules: counters, post lists, media) |

## Known pitfalls
- **Duplicate blocks:** a desktop copy and a mobile copy, one hidden with `desktop-hidden` / `vc_hidden-lg`. Atria keeps the desktop copy. Check that nothing appears twice.
- **Counters and animated numbers:** they render as `0` until JavaScript runs. Read the final value from `data-*` attributes or the text, and flag it.
- **Post lists:** "Latest posts" and portfolio grids are queries, not content. In the outline they show as `uncode-post-titles` or `vc_basic_grid`. Rebuild them as a live list from the content collection, not as frozen text.
- **Backgrounds:** row background images sit in inline styles or `data-*`, not `<img>`. The outline flags `background image`. Make sure the image file is in the media list.
- **Tabs and accordions:** the hidden panels are still in the DOM, so their content is extracted. Check it's all there.

## What the look step needs
Hand over the outline roles (hero → columns → cta…), the column counts per section, and the background flags.
