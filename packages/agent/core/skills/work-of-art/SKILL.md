---
name: work-of-art
description: An ambitious redesign, or a first design, of a whole site — the user picks one of four distinct creative directions, and the site is built around it with a brand of its own. Takes longer and uses more AI credits than a regular build. Only for when the user asks for it by name, as with /work-of-art; any other request to build or redesign a site loads build-site.
user-invokable: true
---

# Work of Art

The home page is designed as paintings first, then written from them as core blocks. It takes the place of the `build-site` skill. Follow these steps in order.

It needs `paint_heroes`, `settle_brand`, `paint_sections` and `write_painted_page`. Without them, or when one of them says WordPress.com is not connected, tell the user that painting a site needs image generation and WordPress.com connected in WordPress Studio, offer a regular build instead, and stop.

## 1. Say what will happen

Open with two or three sentences in your own words: this is a more ambitious redesign than a regular one (or a more ambitious design, for a new site). You will show four creative directions for the site, each a different idea with a brand board of its own and the opening of the home page designed from it, and design the whole site and its brand around the one they pick. Say that it uses more AI credits, from their WordPress.com account, than a regular build or redesign and takes longer. Put this in the same message as your first question, or before you start designing when there is nothing to ask, and do not ask them to confirm it.

## 2. The site

The build works on exactly one site, settled before anything else.

- **Active site, and the request gives no name or the active site's name**: work on it.
- **Active site, and the request gives another name**: ask whether to use the current site or create a new one, and wait for the answer.
- **A "new", "separate" or "another" site, or no active site**: call `site_create`. Ask for a name if the request gives none. When there was an active site and `offer_new_chat` is available, call it right after `site_create` with `/work-of-art` and the whole request as its `prompt`, and end your turn.

For a new site, or one with only WordPress's starter content, ask with `AskUserQuestion`, when you have it, whether it is a one-page or a multi-page site, unless the request says so. A redesign of a site with content of its own keeps its current structure: list its published pages and its menu with `wp_cli`, and design the same pages, addresses and menu, changing only what the user asked to change. When the site's name is clearly a placeholder and the request gives no brand, ask for the name too. Ask nothing else.

When the user asked to be surprised or to skip the questions, ask nothing in this step or the next: paint one opening.

On a live site, the theme and home page visitors see will change. Before step 4, call `confirm_action` as its description says, naming both. A live site that cannot take a custom theme cannot be painted: say so before starting.

## 3. The opening

Write what the opening may say: its navigation, a headline, one or two sentences, one or two button labels, and the facts worth stating. Take them from the request and, on a redesign, from the site itself, and never invent names, prices, dates, awards or quotes. Each opening sets some of it in words of its own. Then call `paint_heroes`. Every direction has a new look, including on a site that has a `DESIGN.md`; pass `keepLook` when the user asked to keep the current one. The look comes from the paintings: `paint_heroes` designs a brand for each idea, paints its board, then paints the opening from that board.

- With `present_design_options`, paint four and ask "Which direction should I build?", with each preview exactly as `paint_heroes` returned it, and a label and one sentence on what sets it apart. Each preview shows the opening with the brand it comes from around it, so this one question settles both. A typed answer that asks for changes, or "Show other options", means calling `paint_heroes` again with that as `feedback`, and `basedOn` when they name the one to change, then asking the same way.
- Without it, call `paint_heroes` with `options: 1` and use what it paints.

## 4. The brand

Call `settle_brand` with the number of the picked opening. It writes `DESIGN.md`, which every later change to the site reads.

## 5. The sections

List what the home page holds below its opening: usually four to six sections and the footer, each with one job no other section does, taken from what a visitor to this business wants to know or do. Write each one's words exactly as the page will set them, from the same facts. When a detail is needed and the user has not given it, such as opening hours or an address, write a plausible placeholder and list it for them at the end. Vary how much the sections say: some hold a single line, some a list of items. Say nothing about how a section looks: that is the painter's job.

A section that lists what the site keeps as entries, such as its articles, products or events, takes their `postType`, so the page lists them live and never goes out of date. Choose `postCount` from what the page is for: a few where they are one part of the story, about ten where they are what visitors come for. Give the section a link to the page that lists the rest.

Then call `paint_sections` once with all of them, and look at every painting with `Read`. When one shows the opening again, or sets other words than you wrote, call `repaint_sections` with its id: the page is written from these paintings, so whatever is wrong in one ends up on the site.

## 6. The page

Call `write_painted_page`. If it fails, fix what the error names and call it again.

## 7. The rest of the site

Load the `block-content` skill before writing any markup.

- Point the links and buttons of the home page, `parts/header.html` and `parts/footer.html` at real pages, or at the sections' ids on a one-page site.
- On a new multi-page site, build the other pages from `DESIGN.md` and the finished home page: the same type, colors, buttons, spacing and image treatment, with arrangements of their own. Each is designed like the home page: sections that use its full width, on its grounds, with text and pictures side by side, and its schedules, prices and lists set large. Reuse the classes in the theme's `assets/page.css` and crop nothing from the paintings. Make their images with `generate_images`, or an image tool of your own, following the `imagery` skill.
- On a site that already had pages, those pages are part of the redesign. Take every published page, a post and the page that lists the posts, and look at each in the new theme. Keep their words and URLs, and give each the new design as above: its layout, type, buttons, form fields and lists. Copy the blocks and templates they need from the old theme into the new one and restyle them, so the new theme works on its own.
- Give every page the home page's header. `parts/header.html` starts as a generic one: replace its markup with the header of the painted opening, its phone menu included, in a wrapper that carries the opening's classes so the same styles apply, and undo there what only the opening needs, such as its height.
- When the request needs a feature core blocks do not provide, such as a form, a shop or bookings, load the `plugin-recommendations` skill, install the plugin, and put its block in the painted section in place of the drawn control.
- Validate what you write with `validate_blocks`.

## 8. Check and polish

Load the `visual-polish` skill and follow it on every page, old and new, and on a post. The paintings are what the user picked: compare the home page with them, and fix the page's CSS in `assets/page.css` rather than rewriting its blocks. Text smaller than painted is meant: its sizes are the brand's. A list of entries is a query loop, showing the site's own. Compare each other page with the finished home page, on desktop and phone: the header and footer, the left edge its content starts from, the type, the buttons and form fields, and that nothing is wider than the phone.

## 9. Close

Say what you built and which pages you checked, name anything you left as it was, list the placeholders the user needs to replace, and offer what they can ask for next, such as another page, a performance audit (`/need-for-speed`) or an SEO audit (`/rank-me-up`).
