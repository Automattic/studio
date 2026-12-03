---
name: classic-to-blocks
description: Convert a site's active classic (PHP template) theme into a new block theme that looks the same. Use this when the user wants to move a classic theme to blocks, full site editing, or the Site Editor.
user-invokable: true
---

# Classic to Blocks

Rebuild the active classic theme as a new block theme with visual parity. Do not modify the classic theme: it stays installed so the user can switch back.

The goal is visual parity. Do not "improve" or "modernize" the design; reproduce it faithfully.

## 1. Check the site and theme

1. Work on the site the user named, or the site from the current context. If neither is clear, ask.
2. Make sure the site is running (`site_start` if needed).
3. Find the active theme: `wp_cli theme list --status=active --fields=name,title,version`.
4. Check that it is a classic theme: `wp_cli eval 'echo wp_is_block_theme() ? "block" : "classic";'`. If it is already a block theme, tell the user and stop.
5. If the active theme is a child theme, its parent supplies the templates the child does not override. Read both, and treat the pair as the design to reproduce.

## 2. Capture the current design

Before you change anything, capture the classic theme as the target:

1. List the published pages: `wp_cli post list --post_type=page --post_status=publish --fields=ID,post_title,post_name`.
2. Call `take_screenshot` with `viewport: "all"` on the home page, a single post, a page, an archive (such as a category), and a URL that returns a 404.
3. Add other key pages: the front page and blog page if they differ, and pages that use a custom page template.
4. Note each URL and screenshot. Step 5 compares against these, and they cannot be taken again once the new theme is active.

## 3. Analyze the classic theme

Read the whole theme in `wp-content/themes/<slug>/`:

1. List the theme's `.php`, `.css` and `.js` files.
2. Read every PHP template: `index.php`, `header.php`, `footer.php`, `sidebar.php`, `single.php`, `page.php`, `archive.php`, `search.php`, `404.php`, `functions.php`, files in `template-parts/`, and custom page templates.
3. Read `style.css` in full. Every rule matters.
4. Read the JS files.
5. Note the header structure, navigation menus and their locations, footer, sidebars and widgets, the template hierarchy it uses, custom post type templates, enqueued styles and scripts, custom functions, `add_theme_support` calls, and Customizer settings (`wp_cli theme mod list`).

## 4. Build the block theme

Load the `block-content` skill before you write any file. Its markup, layout, validation and theme-file rules apply to every file in this step.

Create a new theme with `scaffold_theme`, with `activate: false` so the classic theme stays active until the new one is ready. Name it after the classic theme with "Blocks" added, such as "Flavor Blocks" with the slug `flavor-blocks` for `flavor`. Then fill the scaffold one file at a time:

- **theme.json**: the classic theme's colors as the palette, its fonts and font sizes, spacing, and content and wide widths.
- **style.css**: keep the scaffold's theme header, then port the original CSS rules. Update selectors for block markup, such as `.wp-block-navigation` in place of custom menu markup.
- **functions.php**: enqueue styles, register patterns and block styles, and keep custom functions from the original that the site still needs.
- **templates/**: `index.html`, `single.html`, `page.html`, `archive.html`, `search.html` and `404.html`, plus `front-page.html` and `home.html` when the classic theme has `front-page.php` or `home.php`, and one template for each custom page template.
- **parts/**: `header.html` and `footer.html`, matching the original header (logo, navigation, top bars) and footer, plus a sidebar part if the original has one.

Map PHP to blocks:

| Classic                                                                | Block                                                        |
| ---------------------------------------------------------------------- | ------------------------------------------------------------ |
| `get_header()`, `get_footer()`, `get_sidebar()`, `get_template_part()` | `core/template-part`                                         |
| The Loop                                                               | `core/query` with `core/post-template`                       |
| `the_title()`                                                          | `core/post-title`                                            |
| `the_content()`                                                        | `core/post-content`                                          |
| `the_excerpt()`                                                        | `core/post-excerpt`                                          |
| `the_post_thumbnail()`                                                 | `core/post-featured-image`                                   |
| `the_date()`, `the_author()`, `the_category()`, `the_tags()`           | `core/post-date`, `core/post-author-name`, `core/post-terms` |
| `wp_nav_menu()`                                                        | `core/navigation`                                            |
| `get_search_form()`                                                    | `core/search`                                                |
| `comments_template()`                                                  | `core/comments`                                              |
| `the_posts_pagination()`                                               | `core/query-pagination`                                      |
| `dynamic_sidebar()`                                                    | the blocks that match each widget                            |

Move custom PHP logic into patterns, or into `functions.php` when a pattern cannot hold it. Preserve every color, font, spacing, border, shadow and hover effect, and the responsive behavior.

Run `validate_blocks` on each template and template part right after you write or edit it, as the `block-content` skill requires.

## 5. Activate and compare

1. Activate the new theme: `wp_cli theme activate <new-slug>`.
2. Call `take_screenshot` with `viewport: "all"` on every URL from step 2.
3. Compare each one with its original and fix the differences: header and navigation, typography (fonts, sizes, weights, line heights), colors (backgrounds, text, links, accents), spacing, footer, and the mobile layout.
4. Repeat until the block theme is visually the same as the classic theme.

## 6. Report

Tell the user:

- The new theme's name and slug, and that the classic theme is still installed: `wp_cli theme activate <classic-slug>` switches back.
- What could not be reproduced exactly, and why.
- Widgets, menus or Customizer settings the user may need to check in the Site Editor.
