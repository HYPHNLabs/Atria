# Playbook: Divi and Bricks

## Divi
- **REST and WXR** hold Divi shortcodes (`[et_pb_section][et_pb_row][et_pb_text]…`) for builder pages, so use the **rendered page**. Divi 5 stores block-like markup, and Atria handles both.
- **Outline:**

  | Element | Selector |
  |---|---|
  | Sections | `.et_pb_section` |
  | Columns | `.et_pb_column` |
  | Modules | `et_pb_text`, `et_pb_image`, `et_pb_button`, `et_pb_blurb`, `et_pb_slider`, `et_pb_contact_form`… |

- **Pitfalls:**
  - Theme Builder templates (global header and footer).
  - `et_pb_contact_form` posts to Divi, so it needs the Worker replacement.
  - Bloom and Monarch plugins (popups, share buttons).
  - Responsive copies hidden with `et_pb_hidden_desktop`.

## Bricks
- **Content** is stored in post meta (`_bricks_page_content_2`), **not** in `post_content`. REST `content.rendered` is often empty, so the rendered page is the source. WXR carries the meta.
- **Outline:**

  | Element | Selector |
  |---|---|
  | Sections | `.brxe-section` |
  | Containers | `.brxe-container`, `.brxe-block`, `.brxe-div` |
  | Elements | `brxe-heading`, `brxe-text`, `brxe-image`, `brxe-button`, `brxe-form`… |

- **Pitfalls:**
  - Query loops (rebuild them as live lists).
  - Interactions (animations).
  - `brxe-form` needs the Worker replacement.

## What the look step needs
Hand over the section → container → element tree and the modules per section.
