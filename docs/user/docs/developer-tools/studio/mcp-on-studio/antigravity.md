# Connect Google Antigravity to WordPress Studio

Install the WordPress Studio plugin in Google Antigravity with one `agy` command, and Antigravity can create, run, and change your local WordPress sites.

The plugin adds WordPress Studio’s Model Context Protocol (MCP) server, named `wordpress-studio`, and the WordPress Studio skills to Antigravity. It carries its own WordPress Studio CLI, so you don’t need anything else. Antigravity keeps installed plugins in a read-only folder, so the plugin unpacks its WordPress Studio CLI in the data folder Antigravity gives it, and replaces that copy when the plugin updates.

**Applies to:** Google Antigravity, with its `agy` command in your terminal. The steps match WordPress Studio 2.5.0, and the WordPress Studio app is optional. The **Agents** page in WordPress Studio doesn’t list Antigravity, so you install the plugin from the terminal. You don’t need a WordPress.com account for local sites. To work on WordPress.com sites, create previews, or publish, log in to WordPress.com when the agent asks.

## Before you start

- Google Antigravity, installed and signed in, with the `agy` command in your terminal.
- Node.js 22 or later on your `PATH`. The plugin starts its MCP server with `node`.

## Install the plugin

Run this command in your terminal:

```bash
agy plugin install https://github.com/Automattic/studio-plugins/tree/trunk/wp-studio
```

Then start a new conversation in Antigravity. The first time the plugin starts, it unpacks its WordPress Studio CLI. This takes a few seconds, or a minute or two on Windows.

To update the plugin later, run the same command again.

## Check that Antigravity is connected

1.  Start a new conversation in Antigravity.
2.  Ask: “List my WordPress Studio sites.” Antigravity calls WordPress Studio’s `site_list` tool, then lists your sites or says you don’t have any yet.

An answer without a WordPress Studio tool call doesn’t confirm the connection. Check the conversation’s tool calls to see which tool ran.

## Try these prompts

- “Build a WordPress site for my bakery on my computer.”
- “Redesign the home page of my local Studio site.”
- “Check the speed and SEO of my local site and tell me what to fix.”
- “Start my site Coffee Shop and take a screenshot of its home page.”
- “Install WooCommerce on Coffee Shop and add three sample products.”
- “Create a preview link of Coffee Shop that I can share.”

Replace Coffee Shop with the name of one of your sites. Previews need a WordPress.com login.

## Troubleshooting

### Why isn’t Antigravity on the Agents page?

The **Agents** page in WordPress Studio 2.5.0 installs the plugin for Claude Code, Codex, Cursor, and Grok Build. For Antigravity, run the `agy plugin install` command above.

### Why doesn’t Antigravity see WordPress Studio after I install the plugin?

Antigravity loads plugins when a conversation starts. Start a new conversation.

### Why does the WordPress Studio server fail to start?

The plugin runs with the Node.js on your `PATH`, which must be version 22 or later. Run `node --version` to check it. Update Node.js, then start a new conversation.

## Related

- [MCP on WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/)
- [Connect Claude Code to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/claude-code/)
- [Connect other AI agents to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/other-agents/)
- [Agent Skills in WordPress Studio](https://wordpress.studio/docs/agent-skills-wordpress-studio/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
