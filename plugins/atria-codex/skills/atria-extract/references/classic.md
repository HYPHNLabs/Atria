# Playbook: Classic theme, no page builder

## Where the content is
- **REST API** `content.rendered` gives the post body (the `the_content` filter output). It's clean.
- **The design** lives in PHP templates (`single.php`, `page.php`, `header.php`, `footer.php`, sidebars). Read it from the rendered page: header, nav, footer and widgets are captured site-wide (menus, footer forms, site-wide popups).
- **Shortcodes** from plugins may appear raw in REST (`[gallery]`, `[contact-form-7]`). Atria detects raw shortcodes and uses the rendered page for those pages.

## Structure the outline reads
- No builder markup, so sections are the runs of content between H2 headings.
- The template (page vs post vs custom type) decides the layout. The content is mostly prose.

## Known pitfalls
- **Sidebars and widgets** (recent posts, tag clouds, ads) are theme chrome. They don't belong in content; list them for the look step to decide.
- **Custom fields** (ACF, Meta Box) shown by templates aren't in `content.rendered`. They need WXR, or REST with ACF exposed. Flag any page whose visible text is longer than the extracted text.
- **Legacy shortcodes** that no longer render show up as literal `[shortcode]` text. List them.

## What the look step needs
Hand over the template per content type (page, post, custom types), the header and footer structure, and the sidebar widgets.
