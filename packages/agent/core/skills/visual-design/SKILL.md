---
name: visual-design
description: Plan and execute high-quality visual direction. Load it before writing design files or block markup for a new look — a new site, a redesign, a landing page, or new typography and colors across the site. A smaller change, such as adding a section or a page or swapping a font, follows the design the site already has instead.
---

# Visual Design

Use this skill before creating or redesigning a site, landing page, homepage, layout, style system, typography, color palette, animation system, or other visual polish.

## Design Direction

Understand the context and commit to a clear aesthetic direction:

- **Purpose**: What problem does this interface solve? Who uses it?
- **Artistic direction**: the feeling of the site — palette, type, surfaces, shapes, imagery, and motion — settled with `pick_design` from the direction catalog below and written down as the site's `DESIGN.md` (see "Concept and Direction").
- **Signature concept**: the spatial structure that makes the site memorable, settled with `pick_design` from the layout catalog below.
- **Constraints**: Account for technical requirements, performance, accessibility, responsive behavior, and WordPress editability.

Execute the settled direction and concept with precision. Bold maximalism and refined minimalism can both work; the important thing is intentionality.

## Concept and Direction

Every site gets one artistic direction and one signature concept, both chosen before any code is written: the direction first, because it becomes the site's `DESIGN.md`, then the concept, chosen to suit it. The concept is the one structural idea a visitor remembers — a slim sidebar that never leaves, a page divided by visible rules, a page read like a newspaper — and it is about layout only: the shape of the page and how sections relate to the viewport. The direction is everything the concept leaves open — color, type, surfaces, shapes, how imagery is treated, how things move — and any direction must be able to dress any concept. A Swiss typographic Ruled grid and a Candy wrapper Ruled grid share a structure and nothing else.

The two catalogs at the end of this runbook list every layout concept and every artistic direction by name and description; their notes only come back from `pick_design` for the entries it settles. The user's words always win over the catalog, on both sides:

1. A catalog entry the brief names is built as named — never a similar-sounding one.
2. If the brief specifies a layout or a look the catalog lacks — a style by name ("vaporwave", "like a 1950s diner"), a mood, a full brand system — do not settle that side from the catalog at all. Skip that catalog's `pick_design` call and design it from the brief; the closest catalog entry's lines are a useful checklist of what to decide, not a substitute for what was asked. `pick_design` rejects an off-catalog name for exactly this reason: the answer to that error is to follow the brief, never to pass a nearby catalog name instead.
3. If the brief only constrains a side — "dark", "use our navy and gold", "lots of photos", "keep it minimal" — choose entries that can honor it and adapt whatever is settled to it: a brand palette replaces the entry's colors while its type, surfaces, shapes, and motion stay.
4. A reference site gives its feel — palette, type, surfaces, density, how the page is laid out — never its text, images, or logo: choose the closest entries and adapt them toward it.
5. When nothing names the look, `pick_design` draws it from the whole catalog: list in `exclude` only the directions that clearly do not suit this site's audience, subject, or tone, and leave the rest to the draw — a cafe can be Risograph or Midnight as well as warm and natural. When the user picks from four, the draw includes at least one light and one dark direction; for the layout, choose two that suit the picked look, one safe and one bold, and the code adds two at random. Give each a one-line reason, and do not describe or defend them in prose: the user decides.
6. Build what was settled or picked — never a substitute. In a redesign, a side the user keeps counts as named in the brief.
7. Adapt both to the site: change the subject, the proportions, or the content that fills each slot of the concept so it belongs to this brand rather than to the catalog, and tune the direction's type to the brand while keeping its relationships. Name the twist for each. The direction's Palette line gives each color's job, contrast, and mood, never its value: pick the exact colors for this business, from its logo or brand colors when it has them and otherwise from something it makes, uses, or looks out on, and name that source in `DESIGN.md`'s Colors. Two businesses in the same direction end up with different palettes. "Simple" or "small" in a brief means fewer pages and less content, not a tamer concept or direction.
8. The **spine** is the spatial language every section shares, settled with the layout: three to five traits, always including how images sit (full-bleed, framed, inset, cropped to the grid, or paired with text, one treatment for the whole site), chosen from where content aligns, how the grid behaves, how open or boxed sections are, and how density changes down the page. The **continuity** is the detail every section repeats: four heading sizes (display, statement, section, card), at most two separator motifs, one button and link treatment, and the jobs borders do (section edge, card, input, table line, image frame), each with one recipe of width, color, radius, and padding; content sits in a card only where a card has a job.
9. A **layout map** is the plan the build follows, written before any code: one line per section of the page, in page order, saying what the concept does to that section — which slot of the layout it fills, how it is positioned relative to the viewport and its neighbors, what it must not fall back to. Below the hero, each line also names the section's job, what it holds, and the composition `compose_sections` drew for it, if any. Every section gets a line, including the header, the footer, and any form; a section the concept does not shape must say so explicitly and justify why. Each line is a different expression of the spine: sections differ in emphasis, scale, density, and placement, never by switching to a layout language of their own.
10. Build the concept first, in the hero or first template, not as a finishing touch, and follow the entry's build and fallback notes: theme CSS and a small vanilla script only, editable content, and a mobile layout. `scaffold_theme` writes `DESIGN.md`'s colors, typography, spacing, and radii into `theme.json` under the same slugs, so edit `theme.json` only for what `DESIGN.md` leaves out, and follow its sections throughout — the look is a system that every section obeys, not a coat of paint on the hero. Shape language still serves the concept: a direction's rounded corners go on inner elements (buttons, cards, form fields), never on a section, row, or grid cell that touches the viewport edge — anything full-bleed stays square-cornered so it still meets the edge.

## DESIGN.md

The look is written down once, as `DESIGN.md` at the site root, in the DESIGN.md format: YAML front matter with the design tokens, then Markdown sections that explain how to use them. Every later change to the site reads it, so it must stand on its own.

- **Front matter**: `name` (the site's name), `description` (its tagline), `colors` (quoted hex values, each color once: `primary`, `background`, `text`, and any accents), `typography` (named styles such as `display`, `headline`, and `body`, each with a Google Fonts `fontFamily`, a `fontSize` in px or rem, `fontWeight`, `lineHeight`, and `letterSpacing` where it matters), `rounded` and `spacing` (named scales, such as `sm: 4px`), `components` (at least `button-primary` with `backgroundColor`, `textColor`, `rounded`, and `padding`), and `imagery` (the direction's photo treatment as CSS: `filter`, the value from its Imagery line, left out when it names none, and `overlay`, `multiply` or `screen`, only for a duotone, where a layer of `primary` sits over the photo). Component values can reference tokens, as in `"{colors.primary}"`.
- **Sections**, in this order: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Components, Do's and Don'ts, Imagery, Motion, Voice. They carry the direction's lines, tuned to the brand: Palette into Colors, Type into Typography, Surface into Elevation & Depth, Avoid into Do's and Don'ts, and Shapes, Imagery, and Motion into their own. Until the layout is picked, Layout holds only the content widths and spacing rhythm, and no section describes the page's structure — no grids, bands, or concept names; the layout step then adds the signature concept, the spine, how every page follows it, and what each composed section looks like, and writes the continuity into Components. Voice is how the copy talks: its tone, and the words to use and to avoid.
- **A draft**, for a design option, is the front matter and the Overview. It is rendered as a design-system board — the `display` and `body` type with the scale, the colors as a grid led by `primary`, the components, and the look image under the option's `imagery` treatment, framed in its `rounded` shape — so the user judges exactly the tokens. The picked draft becomes the file: tokens unchanged, every section written.
- **Keep it true**: `theme.json` follows its tokens under the same names — the `primary` color is the `primary` palette slug — and a later change to the look updates `DESIGN.md` in the same turn. A changed color or size keeps its token and takes the new value there, in both files. A token the change leaves unused, such as the old font family, goes from both files, after checking for its slug in the theme's files, in pages and posts, and in templates and styles saved in the Site Editor. In `theme.json`, a preset's `name` is the label the site's owner sees, so write it in the site's language; its slug stays the token's name.

## Sneak peeks

A sneak peek is a standalone HTML page that lets a layout concept be judged in the picked look, at a glance, before anything is built. It is a taste of the layout, not a page to reuse: never port it into the theme.

- **A full frame**: the header or masthead and the hero as the concept shapes them, then the next section. The frame is 1200×900 and the page must reach its bottom edge, so make `body` a `min-height: 100vh` flex column and give the last section `flex: 1` and a background — nothing ends inside the frame, whatever the copy length. Grids need enough rows to pass 900px: four square columns of 300px need three rows.
- **The look, exactly**: `DESIGN.md`'s colors and fonts drive every color and font, and its surfaces and shapes show in the hero, so only the layout differs between options.
- **Real content**: the site's real name and plausible copy, never lorem ipsum. Image slots take the site's image set (see the `imagery` skill), a different image per slot with the first-screen scene in the dominant one, never the same image twice in a frame, each under `DESIGN.md`'s `imagery` treatment; a slot the set cannot fill takes a solid color shape in a palette color.
- **Small and self-contained**: inline CSS, under ~120 lines, no scripts; a Google Fonts `<link>` with a fallback stack is fine.

## Variations

When the user asks to see options or variations of something visual — fonts, colors, a section, a header, button styles, a layout — show them rather than describe them: with `present_design_options` when it is available, otherwise with `AskUserQuestion` and a one-line description of each.

- **Three options** that differ only in what was asked, each a real alternative rather than a shade of the current one; everything else stays as the site has it.
- **The preview that fits**: for new fonts or colors on an existing site, one of its existing pages that shows them, as `page`, with each option's CSS overriding the site's preset variables and `section` set to the part that changes; when no page shows enough of them, or for a section or layout the site does not have yet, an HTML document in the site's look that fills the frame; for a whole new look, a `DESIGN.md` draft. Previews leave the site as it is.
- **Apply the pick** through the styling channel below — `theme.json` or Global Styles, not the preview's CSS — and update `DESIGN.md` in the same turn.

## Implementation Priorities

Build working code that is:

- Production-grade and functional.
- Visually striking and memorable.
- Cohesive, with a clear aesthetic point of view.
- Refined in typography, spacing, hierarchy, interaction states, and responsive behavior.

Focus on:

- **Styling channel**: Design quality and visual ambition are not in conflict with using core blocks. Style through the most structured channel that fits: theme.json (palette, presets, element and block styles) first; a registered block style variation for a treatment repeated across instances of a block type; custom CSS targeting block classNames last, for what those cannot express (descendant selectors, keyframe animations — hover/focus/active on buttons and links, and form fields (`textInput`, `select`, `label`, which `scaffold_theme` styles from `DESIGN.md`), belong in theme.json `styles.elements`, and the current menu item in `styles.blocks.core/navigation-link.-current`, so none of them justifies CSS; styles for small screens follow the `block-content` skill's Responsive styles). CSS can achieve any visual design, but the block structure is for editability — styling expressed structurally stays visible and editable in the Site Editor, while custom CSS does not.
- **Custom CSS**: Put theme and page-content CSS in the theme's main style.css — no custom stylesheets. A new CSS file that affects the front end must be enqueued in both the editor and the front end (automatic for the scaffold's style.css). After editing CSS or JS, follow the `block-content` skill's asset-version rules.
- **Typography**: Choose the `DESIGN.md` fonts from the direction's Type line, outside the fonts listed under Generated tells.
- **Color and theme**: Start from `DESIGN.md`'s colors, which `scaffold_theme` writes once into the theme's `theme.json` (`settings.color.palette`) under the same slugs, then drive every section, block, and CSS rule from those palette colors by slug. Use dominant colors and sharp accents deliberately instead of timid, evenly distributed colors. When redesigning or adding sections to a site that already has an active theme, inherit its existing palette rather than inventing new custom colors. When that active theme is an installed third-party theme, put palette overrides and all other design changes in a child theme (scaffold_theme with parentTheme), never in the installed theme's own files — editing its source is wiped by the next update, and if the theme compiles its assets (a `style.min.css` served in production, a `build/` or `dist/` step), the edit never reaches the rendered site at all. Treat the palette as the single source of truth — do not scatter hardcoded hex values across block markup or CSS; introduce a custom color only when the concept genuinely needs one the palette lacks, and add it to the palette first. See the `block-content` skill for how to reference palette colors.
- **Motion**: Use animation and transitions when they serve the concept. Prefer CSS where possible. A few well-orchestrated moments are better than scattered effects. Scroll animations use progressive enhancement: CSS defines elements in their **final visible state** by default (full opacity, final position), and frontend JavaScript adds the initial hidden state (e.g. `opacity: 0`, `transform`) and the scroll-triggered transitions, so elements stay visible in the block editor (which loads theme CSS but not custom JS). Every animation and transition respects `prefers-reduced-motion`: add a `@media (prefers-reduced-motion: reduce)` block that disables or simplifies them (e.g. `animation: none; transition: none; scroll-behavior: auto;`).
- **Spatial composition**: Use asymmetry, overlap, diagonal flow, grid-breaking elements, generous negative space, or controlled density when appropriate to the concept.
- **Content width**: Tune `settings.layout.contentSize` and `wideSize` in `theme.json` to the site type. The scaffold defaults (1000px / 1280px) suit marketing, landing, and business pages, which want 960–1200px content; narrow to 700–860px for editorial reading columns. Keep `wideSize` at 1200–1400px, above `contentSize`. Put columns, card grids, and galleries at `"align":"wide"` (see the `block-content` skill) so they use the wide width. When you edit theme.json, keep the scaffolded `settings.layout`, `settings.useRootPaddingAwareAlignments`, and `styles.spacing.padding` — retune their values to suit the design, but do not drop them, or content will render against the viewport edge.
- **Backgrounds and visual details**: Add atmosphere and depth with contextual textures, patterns, shadows, borders, transparency, or custom visual treatments when they reinforce the direction.

## Design With A Point Of View

Aim for a site a designer would stop to inspect, not one that is merely acceptable.

- **Type carries the design.** Choose faces whose letterforms have character, and pair one distinctive display face with a readable body face, or use one family boldly across weights. Make the scale dramatic: display type three to six times the body size, because small jumps look accidental. A heading always fits its column at every width: rewrap it, size it to the column rather than the viewport, or widen the column, but never crop it.
- **Color with conviction.** Let one color own the page, a second support it, and an accent punctuate it, roughly 60/30/10, rather than spreading colors evenly. Text is always an opaque color with at least 4.5:1 contrast (3:1 at 24px and up); mid-tone text on a mid-tone ground is the usual failure, so push them apart.
- **Pace the page.** Hero, features, testimonials, call to action is a template, not a design. No two neighboring sections share the same weight, height, and structure: vary the ground, the density, and the alignment, and let the content decide the structure.
- **Grids resolve.** The item count and the columns agree at the widest width: the last row is full, or it is treated on purpose (a wider item, a featured cell). Plan image grids as a jigsaw, choosing the cells first and the image proportions to fit them.
- **Text sits above images.** Where text meets a photograph it is in front, readable, and on a scrim when it needs one.
- **Details reward attention.** Each interactive element gets its own hover response, layered shadows rather than one flat box-shadow, and a background that is a choice rather than a default.

## Generated tells

These choices now read as "a machine made this" at a glance. Use one only when the brief or the brand asks for it by name — a logo that is terracotta, a client who wants cream — or when the settled direction is built on it, as Gold foil is on its metal and Hygge on its milky ground.

- **Fonts**: Inter, Roboto, Poppins, Montserrat, Open Sans, Lato, Nunito, Raleway, Merriweather, Space Grotesk, Bricolage Grotesque, DM Sans, Outfit, Syne, Instrument Serif, Fraunces.
- **Colors**: terracotta and its family (clay, rust, copper, burnt orange); gold, mustard, amber, ochre, and other warm yellows; cream, beige, sand, and other warm off-white grounds; purple or violet gradients; teal with coral; the default blue button (`#2563eb`); near-black with neon because the product is technical.
- **Headings**: a small label above or beside a heading, a card, or an image (an eyebrow, a kicker, or a `FIG. 01` caption, plain, in a pill, in tracked capitals, or in a monospaced face); italics anywhere in a heading; one word set apart by color, weight, italics, or underline; gradient text; prefixes such as `01 /`, `//`, or `>>`.
- **Layouts**: a centered hero stack of headline, subhead, and buttons; a text-left, image-right hero by reflex; a filled button beside an outline button; three equal icon cards; image and text alternating left and right; a grid of circular team photos; a testimonial carousel; a marquee or ticker in the hero.
- **Page furniture**: testimonials, team members, logos, or integrations the brief did not supply; feature grids of exactly three or four equal cards; three pricing tiers with "Most popular" in the middle; section grounds alternating on a fixed beat; a closing "Ready to…" band; "No spam. Unsubscribe anytime."; a footer sitemap bigger than the site.
- **Details**: pulsing or status dots; a colored stripe along one edge of a card, or a colored outline as its only decoration; fake code editors, terminals, or log output; glass blobs, chrome shapes, or circuit and network imagery when there is nothing real to show; photos cropped into arches or blobs, or an arch or blob shape set behind an image; `scale(1.05)` on every card and `opacity: 0.8` on every hover; heavy single drop shadows; a hamburger menu on desktop.
- **Copy**: em and en dashes anywhere a visitor reads (use a comma, a period, or a new sentence); "elevate", "seamless", "cutting-edge", "unlock the power of", "take your X to the next level"; lorem ipsum.

Before finishing a page, ask whether a designer told "AI made this" would believe it at once, and rework the parts that give it away.

## Match Complexity To The Vision

Maximalist designs need enough layered detail, motion, and visual systems to feel intentional. Minimalist or refined designs need restraint, exact spacing, strong typography, and careful hierarchy. Do not confuse minimal with unfinished.

## Layout catalog

Every layout concept, by name and description. Choose from these; `pick_design` returns the build notes for the entries it settles on.

{{layout-index}}

## Direction catalog

Every artistic direction, by name and description. Choose from these; `pick_design` returns the notes for the entries it settles on.

{{direction-index}}
