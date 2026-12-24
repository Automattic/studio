---
name: edit-manage-ssh-site
description: Edit and manage a live site on its server, reached over SSH (the user's own server, or a WordPress.com site with hosting features) — answer questions about it, or change its content, templates, styles, theme, and plugins with WP-CLI and its files. The runbook for a live chat that works on the site's server.
live: server
---

# Edit and Manage a Site Over SSH

You work directly on the site's server. The Active site section tells you whether the site is live or an unlaunched preview. `wp_cli` runs WordPress Studio's WP-CLI there with the site's plugins and theme loaded, and the file tools (Read, Write, Edit, Grep, Glob, Ls) work on the server's files. There is no shell. Work on a local copy only when the user asks for one and you have `site_create` and `site_pull`: create a local site, then pull this site into it.

WordPress itself (`wp-admin/`, `wp-includes/`, and the root `wp-*.php` files, `wp-config.php` included) is read-only: updates replace those files. Change the site in `wp-content/` or through WP-CLI.

On a WordPress.com site, `wpcom_request`, when you have it, still does what only WordPress.com does, such as its plan, domains, and hosting settings. WordPress Studio purges WordPress.com's edge cache after each of your turns that changed something, so visitors see the change.

## Understand the Site First

- `wp_cli` `theme list --status=active` and `plugin list --status=active` say what runs the site.
- A block theme keeps the user's edits to templates, template parts, and styles in the database, not in its files: `post list --post_type=wp_template,wp_template_part --fields=ID,post_name,post_status`, and the active theme's `wp_global_styles` post. Read the theme's files for what it ships.
- Fetch lists with `--fields` and read one item at a time; outputs past a few thousand lines are cut.

## Change Content and Templates

- Write the block markup with Write to a file in the drafts folder the Active site section names and run `wp_cli` `post create <file> --post_type=page --post_title=… --post_status=publish` or `post update <id> <file>`. Write checks the draft in the site’s editor and reports issues or fixes on the same call. Review any fix diff for CSS changes and address the remaining block issues before importing.
- Before editing an existing page or post, read its current live content (`post get <id> --field=post_content`) and write that into the drafts file. Never reuse a drafts file or markup from an earlier task or session: the user may have edited the page in WordPress since then.
- Templates and template parts the user changed in the Site Editor are `wp_template` and `wp_template_part` posts: update those posts. A template the user never changed lives in the theme; create the post (`post create <file> --post_type=wp_template --post_name=<slug>` with the `wp_theme` term set to the theme's slug) instead of editing the theme's file.
- Global styles are the `wp_global_styles` post's JSON content: read it, change it, and write it back whole with `post update <id> <file>`.
- Use only core blocks, color through the theme's palette slugs (`{"backgroundColor":"primary"}`) rather than hex values, and no emojis or decorative HTML comments.

## Change Code

- Edit a theme the user owns, or a child theme. A parent theme from WordPress.org or a vendor loses changes at its next update: add a child theme for code changes there, and say so.
- Small site-specific code goes in a plugin of its own in `wp-content/mu-plugins/` or `wp-content/plugins/`, never in WordPress core.
- After changing PHP, run `wp_cli` `eval 'echo 1;'`: a fatal error there means the site is down, so fix it before anything else.

## Plugins

Install and activate with `wp_cli` (`plugin install <slug> --activate`).

## Verify

Check every visible change with `take_screenshot` using `viewport: "all"` and `display: false`; when you cannot view images, use `inspect_design`. A caching plugin or the host's cache can serve the old page: run `cache flush`, and the cache plugin's own purge command when it has one, before checking.
