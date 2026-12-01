# Playbook: Elementor (including Elementor Pro and Hello theme sites)

## Where the content is
- **REST API** `content.rendered` usually has Elementor's rendered HTML, which is usable. Some sites return thin content; Atria then falls back to the rendered page.
- **Export (WXR)** is the best source. `_elementor_data` post meta holds the full layout as JSON (containers/sections → columns → widgets, with settings). Atria counts the widget types from it. Ask for an export when layouts matter (faithful look).
- **Theme Builder templates** (header, footer, single-post and archive templates) are separate `elementor_library` items. They only appear in WXR or the rendered page.

## Structure the outline reads
| Element | Selector |
|---|---|
| Sections | `.elementor-section`, `.e-con` / `[data-element_type="container"]` (flexbox containers) |
| Columns | `.elementor-column`, nested `.e-con` |
| Widgets | `[data-widget_type="<type>.default"]`, e.g. heading, text-editor, image, button, icon-list, form, nested-carousel, video, lottie, loop-grid |

## Known pitfalls
- **Popups** (`elementor_library` type `popup`) live outside the page. Triggers are in the popup's settings, so ask the owner (see readiness `popup-rules`).
- **Motion effects and entrance animations** use the `elementor-invisible` class. Content is present but hidden before animation. Check it was extracted.
- **Loop grids and posts widgets** are queries. Rebuild them as live lists.
- **Global widgets and kits:** colours and fonts come from the Elementor kit, read from the `--e-global-color-*` CSS variables. Atria's brand extraction picks these up.
- **Forms** (`form` widget) post to Elementor Pro. They need the Worker replacement.

## What the look step needs
Hand over the widget mix per section, container direction and column counts, and the global colours and fonts.
