---
name: edit-manage-mcp-site
description: Edit and manage a site that WordPress Studio reaches only through the site's own MCP server (the MCP Adapter, with the AI plugin and Code Snippets) — answer questions about it, or change its content, templates, styles, theme, plugins and code with its abilities. The runbook for a chat whose site has no WP-CLI and no file access.
live: mcp
---

# Edit and Manage a Site Through Its MCP Server

This site is live on WordPress.com, and the only way to it is its own MCP server, through the `site_` tools. There is no WP-CLI, no shell and no file access: don't ask for them, and don't tell the user they are missing. Everything a site needs can be done with the abilities below.

The server has three tools: `site_mcp_adapter_discover_abilities` lists the site's abilities, `site_mcp_adapter_get_ability_info` gives one ability's input schema, and `site_mcp_adapter_execute_ability` runs one (`ability_name`, `parameters`). Discover the abilities once at the start of a chat; check an ability's schema before its first use.

## The Abilities

- `studio/rest-request` makes a request to any route of the site's REST API as its administrator, inside WordPress. It is the main way to read and change the site: `GET /` lists the routes. Pages and posts (`/wp/v2/pages`, `/wp/v2/posts`, `context=edit` for the raw block markup), templates and template parts (`/wp/v2/templates`, `/wp/v2/template-parts`), global styles (`/wp/v2/global-styles/themes/<theme>` to read the theme's, `/wp/v2/global-styles/<id>` to change the user's), navigation (`/wp/v2/navigation`), media (`/wp/v2/media`), settings (`/wp/v2/settings`), themes and plugins (`/wp/v2/themes`, `/wp/v2/plugins`).
- `studio/run-php` runs PHP once with WordPress loaded and returns its output: for questions no route answers, and one-off changes such as a bulk update.
- `studio/save-snippet`, `studio/list-snippets` and `studio/delete-snippet` manage Code Snippets snippets: code that runs on every request, CSS, or JavaScript. This is where code goes that would otherwise go in a theme or plugin file.
- The `ai/` and `core/` abilities read the site's content, settings and users.

## Understand the Site First

- `/wp/v2/settings`, the active theme (`/wp/v2/themes?status=active`) and the active plugins say what runs the site.
- A block theme keeps the user's edits to templates, template parts and styles in the database: list them with `/wp/v2/templates` and `/wp/v2/template-parts` and read one with `context=edit`.

## Change Content and Templates

- Write block markup and send it as `content` to `/wp/v2/pages` (create) or `/wp/v2/pages/<id>` (update). Use only core blocks, color through the theme's palette slugs (`{"backgroundColor":"primary"}`) rather than hex values, and no emojis or decorative HTML comments.
- To change a template the theme ships, POST its new content to `/wp/v2/templates/<theme>//<slug>`: WordPress saves it as the user's copy and the theme's file stays as it was.
- Change global styles by reading the user's global styles post, merging the change into its `styles` and `settings`, and POSTing the whole object back.

## Change Code

- PHP the site runs on every request (hooks, custom post types, block styles, patterns, shortcodes) goes in a snippet with `studio/save-snippet`, with a clear name and description. Update the snippet by its `id` rather than adding a second one.
- A snippet that fails is turned off and the error comes back: fix it and save it again.
- To give yourself a new ability for later turns, register it in a snippet on `wp_abilities_api_init`, in the `studio` category, with `meta.mcp.public` true.
- Leave the snippet named WordPress Studio as it is: the app and these abilities depend on it.

## Themes and Plugins

- The REST API neither installs nor switches themes. Switch to an installed theme with `studio/run-php` and `switch_theme( '<stylesheet>' );`. When the user asks for a WordPress.org theme the site doesn't have, install it in the same call with `Theme_Upgrader` first.
- Install a WordPress.org plugin with `POST /wp/v2/plugins` (`slug`, `status: active`).

## After a Change

- Call `refresh_browser` once after the changes of a turn, so the preview shows them.
