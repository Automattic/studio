# Agent Skills in WordPress Studio

Agent Skills give your AI coding agent specialized knowledge about WordPress development. WordPress Studio bundles skills you can install into your sites.

An Agent Skill is a `SKILL.md` file that tells an agent how to approach one area of WordPress development. Agents like Claude Code and Cursor read the skills installed in a site and follow them before they start work. You can install skills in every site at once, or only in one site.

**Applies to:** every local site, in the WordPress Studio app. You don’t need a WordPress.com account.

## What Agent Skills do

<span id="what-are-agent-skills"></span>A skill helps an agent handle a task the way an experienced WordPress developer would. For example, skills help agents:

- Build a custom block with the correct `block.json` structure
- Create a plugin that follows WordPress coding standards and security practices
- Work with REST API routes and authentication

## Skills that come with WordPress Studio

<span id="available-skills-in-wordpress-studio"></span>WordPress Studio includes these skills. The folder name each one installs into is in parentheses.

| Skill | Folder | What it covers |
| --- | --- | --- |
| **Studio CLI** | `studio-cli` | WordPress development workflows that use the WordPress Studio CLI |
| **Plugin Development** | `wp-plugin-development` | Hooks, settings API, security, and packaging |
| **Block Development** | `wp-block-development` | `block.json`, attributes, rendering, and deprecations |
| **Block Themes** | `wp-block-themes` | `theme.json`, templates, patterns, and style variations |
| **REST API** | `wp-rest-api` | Routes, endpoints, schema, and authentication |
| **WP-CLI & Ops** | `wp-wpcli-and-ops` | CLI commands, automation, and search-replace |

## Install skills in every site

<span id="installing-and-removing-skills-in-wordpress-studio"></span>Skills you install from **Settings → Skills** go into every existing site right away, and into every new site you create.

1.  Open **Settings** from the account menu at the bottom of the sidebar, or press ⌘, (Ctrl+, on Windows and Linux).
2.  Select the **Skills** page.
3.  Turn on **WordPress skills** to install every skill, or turn on the switch next to each skill you want.

To remove a skill from every site, turn off its switch.

![The Skills page of WordPress Studio Settings, with the WordPress skills option to turn on skills for existing and new sites, and a Manage skills for this site link.](../../../screenshots/images/settings-skills.webp)

## Manage skills for one site

Changes you make for one site apply only to that site.

1.  Choose **Settings** from the site menu, or click **Manage skills for this site** on the **Skills** page of **Settings**.
2.  Select the site’s **Skills** page.
3.  Turn **WordPress skills** on or off for the site.
4.  To open or remove one skill, click **Actions** (**⋯**) next to it and choose **Open in**, **Open on GitHub**, or **Uninstall**.

Turning skills off for a site keeps their files and any edits you made to them.

## Where skills are stored

WordPress Studio copies each installed skill into `.agents/skills/<skill-folder>` in the site’s folder. It also creates a link to each skill in `.claude/skills/`, so Claude Code finds it. This example shows a site with all six skills installed and the Claude Code link for `studio-cli`:

```text
my-site/
├── .agents/
│   └── skills/
│       ├── studio-cli/
│       │   └── SKILL.md
│       ├── wp-block-development/
│       ├── wp-block-themes/
│       ├── wp-plugin-development/
│       ├── wp-rest-api/
│       └── wp-wpcli-and-ops/
├── .claude/
│   └── skills/
│       └── studio-cli → ../../.agents/skills/studio-cli
├── wp-admin/
├── wp-content/
├── wp-includes/
└── wp-config.php
```

You can edit a skill’s `SKILL.md` to change how agents work on that site.

## Related

- [MCP on WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/)
- [WordPress Studio Code](https://wordpress.studio/docs/studio-code/)
- [WordPress Studio sites](https://wordpress.studio/docs/sites/#site-settings)
