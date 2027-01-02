---
name: block-content
description: Write editable WordPress block markup and theme files for local Studio sites. Load it before writing page or post content, template or template-part content, block markup, a full-width section, or `core/html`, and before changing an existing theme's files. Covers where theme changes go (block themes only, child themes), core/html limits, block-theme layout rules, validation, and skeleton-first recipes for page and CSS files longer than ~200 lines.
---

# Block Content

Use this skill before writing or editing page content, post content, templates, template parts, patterns, or any other WordPress block markup, and before changing an existing theme's files.

## Theme Files

- Build new themes as block themes. Work on an existing classic theme in its own terms rather than converting it, and build a new classic theme only when the user explicitly asks — first say once that Studio's design flow and block tools are built for block themes.
- Do NOT edit the files of installed third-party themes (default themes like Ipsum or Twenty Twenty-Five, marketplace/community themes such as Ollie, anything installed via `wp theme install` or already present on the site) — a theme update silently wipes such edits. Default to a child theme: call `scaffold_theme` with `parentTheme` set to the installed theme's slug, then make every customization (style.css, theme.json, templates, parts, patterns) in the child theme. Themes Studio Code created — their style.css Description says "scaffolded by Studio Code" — are safe to edit directly. If the user explicitly asks you to edit an installed theme's files directly, comply, but first warn once that a theme update will overwrite the changes.

## Core Policy

- Use editable WordPress blocks for content and layout. Prefer `core/group`, `core/columns`, `core/heading`, `core/paragraph`, `core/list`, `core/image`, `core/buttons`, and theme CSS.
- Only use `core/html` blocks for inline SVGs, interaction markup with no block equivalent such as marquee or custom cursor markup, or a single bottom-of-page `<script>` block.
- Never use `core/html` to wrap text content, headings, layout sections, lists, or forms.
- For forms or features core blocks do not cleanly provide, load the `plugin-recommendations` skill and use editable plugin blocks.
- No decorative HTML comments such as `<!-- Hero Section -->` or `<!-- Features -->`. Only WordPress block delimiter comments are allowed.
- WordPress renders the wrapper HTML, not the block comment, so every attribute in the comment must also be serialized on the wrapper: `"align":"full"` → the `alignfull` class, `"backgroundColor":"ink"` → `has-ink-background-color has-background`, a block `style` attribute → the matching inline `style`. An attribute that exists only in the comment renders as nothing and marks the block invalid in the editor.
- No custom class names on inner DOM elements. Put custom classes only on the outermost block wrapper via the block `className` attribute.
- A visual treatment repeated across instances of one block type (cards, outline buttons, framed images) is a registered block style variation, not a shared bare class. Register it in the theme's functions.php — `register_block_style( 'core/group', array( 'name' => 'card', 'label' => 'Card' ) )` — apply it with `"className":"is-style-card"`, and style it in `style.css` via `.is-style-card`. Registered variations appear in the editor's Styles switcher, so users can apply or remove the treatment without touching CSS. Keep bare custom classNames for one-off sections.
- Style buttons via `.wp-element-button` — the inner element WordPress applies the button's padding, background, and border to (shared by the button block and buttons from other blocks). A custom class on a button block sits on the `.wp-block-button` wrapper, so descend to `.your-class .wp-element-button`; never style the wrapper directly, or its padding stacks on top of the default and the button doubles in size.
- Style a block through its own settings first: preset slugs (`"backgroundColor"`, `"fontSize"`, below) and a block `style` attribute whose values are presets, such as `"style":{"spacing":{"padding":{"top":"var:preset|spacing|40"}}}`, serialized on the wrapper as above. A font size takes the `"fontSize"` slug rather than a raw `"style":{"typography":{"fontSize":…}}`. These stay editable in the block's sidebar. A `className` plus a rule in the theme's `style.css` is for a treatment those settings can't express; remove any class that has no rule behind it.
- **Responsive styles**: A change for small screens goes in the same settings, under `@mobile` (up to 480px) or `@tablet` (481–782px; a change for every screen up to 782px goes in both). For one block, it goes in the block's own `style` attribute, which is what the Site Editor writes when the user edits with Responsive styles on: `"style":{"@mobile":{"spacing":{"padding":{"top":"var:preset|spacing|40"}},"layout":{"orientation":"vertical"}}}` on a flex group also stacks its row, and `"@mobile":{"layout":{"columnCount":1}}` collapses a grid. For every block of a type, it goes in theme.json `styles.blocks.<block>.@mobile`, with `elements` nested inside it (top-level `styles.elements` take no breakpoint). `settings.viewport` moves the breakpoints. `@media` rules in `style.css` are for what those cannot target (descendant selectors, a concept's own classes).
- Headings and paragraphs also take gradient text and text shadow as settings. Gradient text is `<!-- wp:heading {"style":{"background":{"gradient":"var:preset|gradient|gold","backgroundClip":"text"}}} -->` around a plain `<h2 class="wp-block-heading">`: WordPress adds the background styles when it renders, so they stay off the wrapper; the gradient is a slug from `settings.color.gradients` or a raw `linear-gradient(…)`. A text shadow is `<!-- wp:paragraph {"textShadow":"strong"} -->` around `<p class="has-strong-text-shadow">`, with a slug from `settings.typography.textShadowPresets` (core provides `light` and `strong`).
- Prefer theme palette colors over hardcoded hex. Apply block colors with palette **slug** attributes — `{"backgroundColor":"accent-1","textColor":"base"}` — and in `style.css` reference palette colors as `var(--wp--preset--color--<slug>)`. Discover the available slugs from the active theme's `theme.json` `settings.color.palette` (for a theme you are building, the palette you defined there); when you want a color the palette lacks, prefer adding it to the palette and referencing its slug. Keeping colors on the palette keeps sections in sync with Global Styles, theme switching, and light/dark variations. A raw hex value is fine for a deliberate one-off, but it should be the exception, not the default.
- Prefer theme font-size presets over raw values, the same way as palette colors. Apply text sizes with slug attributes — `{"fontSize":"large"}` — and in `style.css` reference them as `var(--wp--preset--font-size--<slug>)`. Discover the slugs from the active theme's `theme.json` `settings.typography.fontSizes`; when a size the scale lacks recurs, add it to the scale (e.g. an `x-small` preset) and reference its slug. A raw size is fine for a deliberate one-off, but a value repeated across blocks belongs in the scale.
- Use `core/spacer` for empty spacing elements, not empty `core/group` blocks.
- No emojis anywhere in generated content.

## Layout Cascade

WordPress constrains children of `core/post-content` and any constrained-layout container to `theme.json`'s `settings.layout.contentSize`. Custom CSS such as `.hero { width: 100% }` does not override core layout selectors like `.is-layout-constrained > *:not(.alignwide):not(.alignfull)` because they are more specific.

**There is no core default for `contentSize`.** When the active theme's `theme.json` declares neither `settings.layout.contentSize` nor `wideSize`, WordPress omits the `max-width` declaration from those constrained-layout rules altogether — `layout: {"type":"constrained"}` then constrains nothing and every block runs the full width of its container. Themes created with `scaffold_theme` declare both, along with `useRootPaddingAwareAlignments` and `styles.spacing.padding` for the horizontal gutter. Keep all three when you edit `theme.json`; retune the values to suit the design, but do not drop them. In a theme that lacks them, add them there rather than patching widths and padding section by section in CSS.

Use these patterns:

- **Full-bleed section, constrained inner content**: for a full-width hero, banner, or CTA with centered content, use an outer `core/group` with `{"align":"full","layout":{"type":"constrained"}}`, then place normal inner blocks inside it.
- **Full-bleed section, wide inner content**: for multi-column rows, card grids, feature grids, and galleries, keep the same outer group and add `"align":"wide"` on the inner `core/columns`, `core/group`, or `core/gallery` so it spans `wideSize` instead of the reading column. Without it, a three-column row is squeezed into `contentSize`. Reserve the plain reading column for text-only blocks.
- **Full-bleed section, full-bleed inner content**: for image grids, edge-to-edge galleries, and similar layouts, use outer and inner `core/group` blocks with `{"align":"full","layout":{"type":"default"}}`.
- **Standard constrained content**: omit `align` and write normal blocks.

The common failures are a hero or banner that was intended to be full-width but still renders in the narrow content column, and a columns or grid block left at the reading width when it should be `"align":"wide"`. Fix that in markup by adding `align: "full"` on the outer group or correcting the inner `layout` type, not by trying to force width in CSS.

### Horizontal Padding

WordPress supplies horizontal padding in exactly one place: the root gutter (`styles.spacing.padding`) lands on full-width constrained groups via `.has-global-padding`, and core zeroes it again on constrained groups nested inside them. Every other box gets none — a full-width section with a `default`, `flex`, or `grid` layout, and any group, column, or cover that paints its own background, border, or shadow (a card, a callout, a tinted panel). Block themes do not load core's default `.has-background` padding either. Text sitting flush against its own background, border, or the viewport edge is the most common tell of an unfinished section, so:

- Whenever a block paints its own box, give it horizontal padding through its spacing setting — `"style":{"spacing":{"padding":{"left":"var:preset|spacing|40","right":"var:preset|spacing|40"}}}` — or, for a registered block style variation, in its rule in `style.css` — `.is-style-card { padding: 1.5rem; }`.
- Give a non-constrained full-width section the same gutter as the rest of the page: place its text inside a constrained inner group, which keeps the gutter when it sits directly in a full-width `default` group, or set its left and right padding to `var(--wp--style--root--padding-left)` in its spacing setting.

### Badges and Tags

To make a badge or tag hug its text, wrap it in a group with `{"layout":{"type":"flex"}}`, not a `display` rule; the group's `justifyContent` sets where it sits. Give the label its look through the paragraph's own settings (colors, padding, border), so it stays editable in the sidebar with no class or CSS.

## Root Block Gap

WordPress inserts a `margin-block-start` equal to the block gap between the top-level children of the rendered template — between the header template part, the main group, and the footer template part (`:where(.wp-site-blocks) > *`). Core supplies a default gap (24px) even when the theme's `theme.json` never declares `styles.spacing.blockGap`, so a gap appears there that no markup asked for.

- Themes created with `scaffold_theme` already zero this in `style.css` (`.wp-site-blocks > * + * { margin-block-start: 0; }`) — sections butt edge-to-edge and own their vertical rhythm via their own padding, and `main` gets its padding back through the `.wp-site-blocks main` rule next to it so templates the theme does not author (plugin templates) still clear the header and footer. Keep both rules when editing the file.
- When working in a theme without that reset, add the same rules to the theme's `style.css` instead of compensating with negative margins or guessing at the extra space.
- Do not zero the gap by setting `styles.spacing.blockGap: "0"` in `theme.json` — that value cascades as the default gap inside every flow and constrained layout and collapses content rhythm site-wide.
- When you want visible space between top-level sections, add it deliberately (padding on the sections) so the spacing is designed, not inherited.

## Page Titles

A page shows its title as the `h1`, above its content. On an ordinary page, start the content at `h2`. On a designed page, give the hero its own `h1`: when `wp_cli post create/update` saves it, Studio gives the page a template without the title, if the theme has one (themes from `scaffold_theme` do). In a theme with none, add a copy of `page.html` without the title and register it in theme.json `customTemplates` before saving; leave the title in `page.html`, which ordinary pages need, and don't add a `front-page.html` for this, since it also replaces the front page of a blog.

## Menus

Build a site's menu once its pages exist, as a `wp_navigation` post. Give each item its page's address, as in `<!-- wp:navigation-link {"label":"About","url":"/about/"} /-->`; Studio links it to the page when `wp_cli` saves the post.

- Leave the header's `<!-- wp:navigation /-->` without a `ref` and without inner links. A navigation block with neither renders the most recently published `wp_navigation` post, so the theme files hold no database IDs.
- Write the links to a scratch file in the site directory and create the post with `wp_cli post create <file> --post_type=wp_navigation --post_status=publish --post_title=Header`. To change the menu later, update that post (`wp_cli post list --post_type=wp_navigation`).
- Style the current page's item in theme.json `styles.blocks.core/navigation-link.-current`.
- A second menu, such as one in the footer, needs its own `wp_navigation` post and `{"ref":<id>}` on its navigation block.
- A header whose navigation holds typed page URLs: when you change that menu, move its items into a `wp_navigation` post as above and empty the header's navigation block.

## Site Logo

A logo the user provides, or one the site already shows, lives in the media library and WordPress's site logo setting, not in the theme's files, so the owner can change it once in WordPress for the whole site.

- Set it with `wp_cli option update site_logo <attachment-id>`, unless `wp_cli option get site_logo` shows that logo is already set. `wp_cli media import <file> --porcelain` adds a file that is not in the media library yet and prints its ID.
- Show it with `<!-- wp:site-logo {"width":160} /-->` everywhere the design has the logo, such as the header and footer, in place of the Site Title there. A site without a logo keeps the Site Title.

## Anchor Links in Shared Parts

Header and footer template parts render on **every** template — blog posts, archives, search results, the 404 page — not just the front page, even on a one-page site. A bare-hash link such as `"url":"#contact"` resolves against whatever URL the visitor is on, so it works on the front page and silently does nothing everywhere else.

- In template parts and any other shared markup, write anchor links home-relative: `<!-- wp:navigation-link {"label":"Contact","url":"/#contact"} /-->`.
- Give each target section an `anchor` attribute on its outermost block — `{"anchor":"contact","align":"full"}` renders `id="contact"` — rather than hand-writing an `id` in `core/html`.
- A bare hash is fine only for a link living in the same page's own content, such as a hero button scrolling to a section further down that page.

## Skeleton-First Recipes

For long files over about 200 lines, write a small skeleton first and fill anchors across later `Edit` calls.

### Theme CSS

For `style.css`, start with custom properties and anchor comments only:

```css
:root {
	/* Map section variables onto the theme palette — reference preset slugs,
	   never hardcode hex here. The slugs come from theme.json's color palette. */
	--site-bg: var( --wp--preset--color--base );
	--site-text: var( --wp--preset--color--contrast );
}

/* === reset === */
/* === typography === */
/* === block styles === */
/* === effects === */
/* === responsive === */
```

Keep the skeleton under 2KB. Fill the anchors with as few `Edit` calls as the payload limit allows: one entry in `edits[]` per anchor, its `oldText` the anchor line and its `newText` the anchor plus the new styles, several entries per call and under ~8KB of new text per call. A typical `style.css` takes two or three such calls, never one call per anchor. A section's padding and colors are block settings, and form fields are theme.json's `textInput`, `select` and `label` elements, which reach the search block, the comment form and Jetpack Forms: neither is a rule here; `style.css` holds block style variations, effects block settings can't express such as animations, and the responsive rules Responsive styles above leaves to CSS. Never set `display` or width on a class used as a block `className` — alignment and shrink-wrapping belong in block markup (see Shrink-Wrapped Labels).

When `scaffold_theme` was used, do not `Write` over the scaffolded `style.css`; it already contains the required theme header. Use `Edit` to append the `:root` block and anchor comments below the existing content.

### Page Content

For long page content:

1. Create the page empty:

```text
wp_cli post create --post_content=""
```

2. Write `<site>/tmp/page-<slug>.html`, not a file inside the theme, with small section anchors:

```html
<!-- section:hero -->
<!-- section:features -->
<!-- section:cta -->
```

3. Fill the anchors with editable blocks, several per `Edit` call: one `edits[]` entry per section, under ~8KB of new text per call. Never wrap a section in `core/html`.
4. Address any block issues reported on the file-tool result before importing it. If an editor fix was applied, use the diff to check whether related CSS selectors need to change.
5. Apply the content once:

```text
wp_cli post update <id> tmp/page-<slug>.html
```

Do not use `--post_content-file=<path>`: it is not a WP-CLI option, so WP-CLI never reads the file and the post content is not updated. If you apply with `wp_cli eval` and `wp_update_post`, wrap the post array in `wp_slash()` so backslash escapes in block-attribute JSON survive the round trip.

## Editing Existing Content

The live `post_content` in the site database is the only source of truth for an existing page or post. The user may have edited it in the WordPress editor (for example, replaced placeholder images with real ones) since you last touched it, and applying a stale copy silently destroys those changes. Never start an edit from a `tmp/page-*.html` file left over from an earlier task or session, and never rebuild a page's content from conversation memory. Building a file across consecutive turns within one task, as in the skeleton-first recipe, is fine.

Before ANY edit to an existing page or post:

1. Read the live content and write a fresh working copy:

```text
wp_cli post get <id> --field=post_content
```

Write that content to `<site>/tmp/page-<slug>.html`, overwriting any leftover scratch file. For a large page, after the required read above, copy the live content directly to the file to avoid transcription errors:

```text
wp_cli eval '@mkdir(ABSPATH . "tmp"); $c = get_post_field("post_content", <id>, "raw"); file_put_contents(ABSPATH . "tmp/page-<slug>.html", $c); echo "hydrated " . strlen($c) . " bytes";'
```

If the byte count is 0 and the page is not expected to be empty, stop and re-check the post ID.

2. `Read` the hydrated file and make targeted `Edit`s against it.
3. Apply immediately, in the same work burst, with `post update <id> tmp/page-<slug>.html`. Address any block issues reported on the Write or Edit result, and any issues `wp_cli` reports before saving. If other work intervened or the user may have touched the page since the read, read a fresh copy and re-apply your edits to it before applying.

## Validation

- In WordPress Studio chat, Write and Edit check new or changed top-level blocks in theme templates, parts, patterns and files that open with a block, including page drafts. The result is on the same call. `wp_cli post create/update` checks changed blocks in content supplied by file or `--post_content` before saving the post.
- Editor fixes that preserve visible text come with a diff for CSS review. Fixes that would drop visible text are not applied. Rewrite any reported `core/html` policy violations as editable blocks, and repair any remaining invalid blocks where they live.
