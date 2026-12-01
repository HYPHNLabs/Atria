# Playbook: Block editor (Gutenberg) and block themes

## Where the content is
- **REST API** `content.rendered` is clean, semantic HTML with `wp-block-*` classes. This is the best case.
- **Export (WXR)** has the raw block markup (`<!-- wp:heading {...} -->`) with every block's attributes. Useful for columns, cover images and colours.
- **Block themes** (`wp-site-blocks`) put the header, footer and templates in `wp_template` / `wp_template_part`. Those come from the rendered page or WXR, not from the post content.

## Structure the outline reads
- **Sections:** the top-level blocks of the content (cover, group, columns, media-text, query, gallery, heading, paragraph…).
- **Columns:** `.wp-block-column`.
- **Widgets:** every nested `wp-block-<name>`.

## Known pitfalls
- **Query Loop blocks** (`wp-block-query`, `post-template`) are listings, not content. Rebuild them as live lists from the collection.
- **Synced patterns** (`wp_block`) repeat across pages. Extract them once, as a component.
- **Embeds** (`wp-block-embed`) keep their provider URL. Use a lazy-loaded embed component.
- **Custom blocks** from plugins (`wp-block-<plugin>-…`) need mapping. List them in the review.

## What the look step needs
Hand over the block tree per page (cover → columns → gallery), the theme.json colours and fonts, and any synced patterns.
