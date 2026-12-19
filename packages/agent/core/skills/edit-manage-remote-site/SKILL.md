---
name: edit-manage-remote-site
description: Edit and manage one of the user's live remote sites (WordPress.com, or Pressable through the WordPress.com endpoints) — answer questions about it, or change its content, templates, styles, theme, and plugins within what its plan allows. Covers the plan check, API namespaces and endpoints, response-size limits, and visual verification.
user-invokable: true
live: wpcom
---

# Edit and Manage a Remote Site

Use this skill for any work on one of the user's WordPress.com sites. These sites are live: change them only with `wpcom_request`, never with WP-CLI, Bash, or local site files. Work on a local copy only when the user asks for one (create a local site with `site_create`, then `site_pull` the WordPress.com site into it). Without `wpcom_request`, tell the user you can't change the live site from here, and offer a local copy that `site_push` can publish back.

## First: Check the Plan

Before any change, call `GET /` with `apiNamespace: ""`. `plan.features.active` lists the features this site's plan includes, such as `global-styles`, `custom-design`, or `install-plugins`. A change that needs a feature the list lacks isn't available on this site's plan: say so, and link to https://wordpress.com/pricing, which lists what each plan includes. Inline styles and block style attributes are no way around a missing design feature; they produce invalid blocks on WordPress.com.

Publishing a local Studio site to WordPress.com is a `site_push`, which needs a plan with hosting features. A site without one, such as a Free site, can't receive a local site, its theme, or its plugins. On that site Studio makes light edits in place: its content, and the styles its plan allows, on a theme from its own catalog. When the user wants their local site there, tell them the plan doesn't support it and link to https://wordpress.com/pricing.

## Block Content

- Use only core WordPress blocks. No custom HTML blocks except for inline SVGs.
- No decorative HTML comments (e.g. `<!-- Hero Section -->`); only block delimiter comments.
- Color content from the active theme's palette using block color-slug attributes (e.g. `{"backgroundColor":"primary","textColor":"base"}`) rather than hardcoded hex values; introduce a custom color only when the palette genuinely lacks one.
- No emojis anywhere in generated content.

## Tool Shape

`wpcom_request` supports both the WordPress REST API and WordPress.com REST API endpoints:

- `siteId`: the site's WordPress.com ID (the Active site section gives it; `site_list` lists the others)
- `method`: `GET`, `POST`, `PUT`, or `DELETE`
- `path`: relative to `/sites/{siteId}/`, such as `/posts`, `/posts/123`, or `/templates`
- `query`: optional query parameters object
- `body`: optional request body for `POST` and `PUT`
- `bodyFile`: optional staged JSON file path for `POST` and `PUT`; the parsed JSON object becomes the entire request body
- `bodyFiles`: optional map of top-level request body field names to staged file paths for `POST` and `PUT`; each file becomes that field's string value
- `apiNamespace`: defaults to `"wp/v2"`; set to `""` for WordPress.com REST API v1.1, or `"wpcom/v2"` for WordPress.com v2 endpoints

Prefix `path` with `!` only for absolute paths such as `!/me`.

## Namespace Selection

Prefer `wp/v2` for standard WordPress resources:

- Posts, pages, media, categories, tags, users, comments
- Templates, template parts, navigation, global styles, block patterns
- Block types and search

Use WordPress.com v1.1 by setting `apiNamespace: ""` for WordPress.com-specific resources:

- Site info: `GET /`
- Site settings: `POST /settings`
- Plugin management: `GET /plugins`, `POST /plugins/{slug}/install`, `POST /plugins/{slug}` with body `{ active: true }` or `{ active: false }`
- Theme switching: `GET /themes`, `POST /themes/mine` with body `{ theme: "slug" }`
- Media upload from URL: `POST /media/new` with body `{ media_urls: [...] }`

## Common wp/v2 Endpoints

- Posts and pages: `GET /posts`, `GET /posts/{id}`, `POST /posts`, `POST /posts/{id}`, `DELETE /posts/{id}`
- Media: `GET /media`, `POST /media`
- Templates: `GET /templates`, `GET /templates/{id}`, `POST /templates`, `POST /templates/{id}`, `DELETE /templates/{id}`
- Template parts: `GET /template-parts`, `GET /template-parts/{id}`, `POST /template-parts`, `POST /template-parts/{id}`
- Navigation: `GET /navigation`, `POST /navigation`, `POST /navigation/{id}`
- Global styles: `GET /global-styles/{id}`, `POST /global-styles/{id}`
- Categories and tags: `GET /categories`, `POST /categories`, `GET /tags`, `POST /tags`
- Block types: `GET /block-types`, `GET /block-types/{name}`
- Search: `GET /search?search={query}`

To find the global styles ID, first call `GET /themes?status=active`; the active theme's `_links["wp:user-global-styles"][0].href` contains the ID.

Use `per_page` and `page` for pagination. Use `status` to filter by publish status. For creating or updating content, pass block markup in the `content` field of the request body.

## Response Size Control

Minimize response sizes to avoid exceeding tool output limits:

- Use `_fields` for `wp/v2`.
- Use `fields` for WordPress.com v1.1.
- Exclude heavy fields such as `content` when listing resources.
- Fetch lightweight listings first, then fetch individual resources by ID when full content is needed.
- When using `fields` with v1.1, always include `ID`.

Examples:

```text
GET /posts?_fields=id,slug,title,status
GET /plugins?fields=ID,name,description,URL
```

## Large Request Bodies

For generated page content, template content, template-part content, global styles, or CSS, do not inline large generated strings in `wpcom_request.body`.

Stage request payload files in the payload folder that `wpcom_request`'s description names (`tmp/ai-payloads/` in Studio's app data) using small `Write` or `Edit` steps, and pass their absolute paths.

Use `bodyFiles` when staged files should become string fields inside the request body:

```text
body: { "status": "publish" }
bodyFiles: { "content": "<payload folder>/home.html" }
```

The `bodyFiles` keys must be top-level REST body field names such as `content`, `excerpt`, or `css`, not filenames or nested paths. Do not use keys like `home.html`, `styles.css`, `content.raw`, or `styles.color.background`.

Staged payload files are single-use. When updating an existing resource, restage the file from its freshly fetched current content (`GET` with `context=edit`) — never reuse a payload file written for an earlier request or session. The live content may have changed since it was staged (for example, edits made in the WordPress editor), and resending a stale file overwrites those changes.

Use `bodyFile` when the staged file is the complete JSON request body, especially for endpoints that expect nested JSON objects such as `POST /global-styles/{id}`:

```text
bodyFile: "<payload folder>/global-styles.json"
```

Do not combine `bodyFile` with `body` or `bodyFiles`.

## Workflow

1. Check the site plan first (see above).
2. Understand the site with lightweight reads, such as `GET /posts` and `GET /themes?status=active`.
3. Before updating existing content (a post, page, template, or template part), fetch its current raw content first — for example `GET /posts/{id}?context=edit&_fields=id,content` — and base the update on that response. Never resend previously staged or remembered content; the user may have edited it in the WordPress editor since.
4. Make changes with POST requests to create or update content, manage templates, switch themes, or manage plugins. For content, template, or design changes the plan allows, load the `visual-design` skill first and follow the site's existing palette and theme, styling through block attributes and global styles; its catalogs, DESIGN.md, and `scaffold_theme` are for local sites.
5. Verify with `take_screenshot` using `viewport: "all"` for desktop and mobile and `display: false`; when you cannot view images, verify from the rendered DOM with `inspect_design` instead.
6. If an operation fails, inspect the error and try a lightweight GET request to discover the available shape before retrying.
