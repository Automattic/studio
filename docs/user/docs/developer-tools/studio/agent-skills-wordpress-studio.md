# Agent Skills in WordPress Studio

Agent Skills give AI agents specialized instructions for WordPress tasks. WordPress Studio bundles skills and lets you create, edit, and share your own.

An Agent Skill is a `SKILL.md` file that tells an agent how to approach one area of WordPress development. Agents like WordPress Studio Code, Claude Code, and Cursor load skills when a request matches their description, or when you run a skill’s `/command`. You can manage skills for every site at once or for one site.

**Applies to:** the WordPress Studio app (`studio ui` and desktop) and `studio mcp`. You don’t need a WordPress.com account.

## What Agent Skills do

<span id="what-are-agent-skills"></span>A skill helps an agent handle a task the way an experienced WordPress developer would. For example, skills help agents:

- Build a custom block with the correct `block.json` structure
- Create a plugin that follows WordPress coding standards and security practices
- Work with REST API routes and authentication

## Skills that come with WordPress Studio

<span id="available-skills-in-wordpress-studio"></span>WordPress Studio includes these skills for each site. The folder name each one installs into is in parentheses.

| Skill                  | Folder                  | What it covers                                                    |
| ---------------------- | ----------------------- | ----------------------------------------------------------------- |
| **Studio CLI**         | `studio-cli`            | WordPress development workflows that use the WordPress Studio CLI |
| **Plugin Development** | `wp-plugin-development` | Hooks, settings API, security, and packaging                      |
| **Block Development**  | `wp-block-development`  | `block.json`, attributes, rendering, and deprecations             |
| **Block Themes**       | `wp-block-themes`       | `theme.json`, templates, patterns, and style variations           |
| **REST API**           | `wp-rest-api`           | Routes, endpoints, schema, and authentication                     |
| **WP-CLI & Ops**       | `wp-wpcli-and-ops`      | CLI commands, automation, and search-replace                      |

## Manage skills for all sites

<span id="install-skills-in-every-site"></span><span id="installing-and-removing-skills-in-wordpress-studio"></span>**Settings → Skills** shows **Skills for all sites**, which work on every WordPress Studio site and are served to external agents over `studio mcp`.

1.  Open **Settings** from the account menu at the bottom of the sidebar, or press ⌘, (Ctrl+, on Windows and Linux).
2.  Select the **Skills** page.
3.  Switch between **WordPress Studio** (`~/.studio/skills`) and **Other agents** (`~/.agents/skills`, skills shared by your other coding agents). Turning on a skill under **Other agents** links it into `~/.studio/skills` so edits or deletions apply in both places.
4.  Click **Add skill** to create a new global skill, or use the **Actions** (**⋯**) menu on any skill to **Edit**, **Open in**, or **Delete** it.

![The Skills page of WordPress Studio Settings, showing Skills for all sites, WordPress Studio and Other agents tabs, Add skill, and a Skills for this site link.](../../../screenshots/images/settings-skills.webp)

## Manage skills for one site

Changes you make on a site’s **Skills** page apply only to that site. If a site skill has the same folder name as a global skill, the site skill takes precedence.

1.  Choose **Settings** from the site menu, or click **Skills for this site** on **Settings → Skills**.
2.  Select the site’s **Skills** page (**Skills on this site**).
3.  Click **Add skill** to create a site-only skill, or turn existing skills on or off. (Switching a skill off moves it to `.agents/disabled-skills/` without deleting your files.)
4.  Click **Actions** (**⋯**) next to a skill to **Edit**, **Open in**, **Open on GitHub** (for bundled WordPress skills), **Uninstall**, or **Delete**.

## Create and edit skills

You can create a skill from **Settings → Skills** (**Add skill**) or directly in chat with `/create-skill` (or **Create in chat instead** in the editor):

1.  **Name**: the display name (up to 64 characters when normalized to a lowercase `/<command>` slug, such as `Lookbook post` → `/lookbook-post`).
2.  **When should agents use it?**: a short description (up to 1,024 characters) so agents know when to load the skill automatically.
3.  **Instructions**: the steps the agent follows (up to 20,000 characters), saved as `SKILL.md`.
4.  Click **Create skill** (or **Save changes** when editing). Existing skills also list `SKILL.md` and up to 49 companion files under **Files**.

In the WordPress Studio Code composer, type `/` or `$` to pick a skill. Accepted skills appear as clickable labels that open the skill’s name and description.

## Choose skills for a bot

In Multiplayer mode, open **Settings → Bots** and add or edit a bot. Open **Skills** below **Tools** to pick which WordPress Studio, site, and global skills it can use. A site skill is available only in chats on that site. If a picked skill is removed, it stays selected but is unavailable until it comes back.

Use **Add skill** under **This bot’s skills** to write instructions only that bot can load. Its own skill takes precedence over a shared one with the same name. If the bot can save skills, you can also ask it to save or update its own skills in chat. The built-in WordPress Studio agent can still use all its usual skills.

## Where skills are stored

- **For all sites:** `~/.studio/skills/<skill-folder>/SKILL.md` (with disabled skills moved to `~/.studio/disabled-skills/`). Skills linked from `~/.agents/skills/` remain symlinked there.
- **For one site:** `<site>/.agents/skills/<skill-folder>/SKILL.md`, with a symlink in `.claude/skills/` so Claude Code finds it:

```text
my-site/
├── .agents/
│   └── skills/
│       ├── studio-cli/
│       │   └── SKILL.md
│       └── lookbook-post/
│           └── SKILL.md
├── .claude/
│   └── skills/
│       ├── studio-cli → ../../.agents/skills/studio-cli
│       └── lookbook-post → ../../.agents/skills/lookbook-post
├── wp-admin/
├── wp-content/
├── wp-includes/
└── wp-config.php
```

## Related

- [MCP on WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/)
- [WordPress Studio Code](https://wordpress.studio/docs/studio-code/)
- [WordPress Studio sites](https://wordpress.studio/docs/sites/#site-settings)
