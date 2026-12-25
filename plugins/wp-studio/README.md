# WordPress Studio plugin

Build, design, and manage WordPress sites from Codex in the ChatGPT app, Claude Code, Cursor, Grok
Build, or Google Antigravity, with [WordPress Studio](https://wordpress.studio/). Ask for a site and Studio creates it on
your computer, asks about the look and the layout with rendered previews, builds a block theme, and
checks the result visually. Publish it to WordPress.com when you are ready.

## Install

In WordPress Studio, open **Settings** → **Agents**. If your app shows **Installed**, skip the installation steps below.
For ChatGPT or Cursor, click **View plugin** and finish installing in
[ChatGPT’s plugin directory](https://chatgpt.com/plugins/plugins_6ad3ad9e33f48191b7ee5f08bf3b6e7e?open_in_app)
or [Cursor’s marketplace](https://cursor.com/marketplace/wordpress/wp-studio).
For other apps, click the button next to the app’s name.

To install from the terminal, sign in to Codex with your ChatGPT account and run this command.

```bash
codex plugin add wp-studio@openai-curated-remote
```

Restart the ChatGPT app afterwards.

In Claude Code:

```bash
claude plugin marketplace add Automattic/studio-plugins
claude plugin install wp-studio@studio
```

Claude Code runs the plugin with the Node.js on your `PATH`, version 22 or later. In the Claude app,
it works in the Code tab and in Cowork tasks on your computer, not in regular chats.

In Cursor, type `/add-plugin wp-studio` in a chat with the agent, or add it from
[Cursor's marketplace](https://cursor.com/marketplace/wordpress/wp-studio). To install it by hand
instead:

```bash
git clone --depth 1 https://github.com/Automattic/studio-plugins
mkdir -p ~/.cursor/plugins/local
cp -R studio-plugins/wp-studio ~/.cursor/plugins/local/WordPress-Studio
```

Restart Cursor afterwards. Cursor runs the plugin with the Node.js on your `PATH`, version 22 or
later.

In Grok Build:

```bash
grok plugin install Automattic/studio-plugins@claude-directory --trust
```

Grok Build runs the plugin with the Node.js on your `PATH`, version 22 or later.

In Antigravity:

```bash
agy plugin install https://github.com/Automattic/studio-plugins/tree/trunk/wp-studio
```

Any other MCP client can run the server directly: add a stdio server named `wordpress-studio` that
runs `studio mcp`.

## Use

Ask: **Build a WordPress site for my bakery.**

In the ChatGPT app, open **WordPress** from the sidebar to see your local Studio sites and your WordPress.com sites. Each
site has its own page: start or stop it, open WP Admin, run a speed or SEO audit, pull a live site
into Studio, or log in to WordPress.com.

## The Studio CLI

The plugin carries the Studio CLI of its own version. The copies in Anthropic's directory,
Antigravity's marketplace and Cursor's marketplace don't carry it: the first time one starts, it downloads it from that version's
[Studio release](https://github.com/Automattic/studio/releases) on GitHub and checks it against the
SHA-256 it carries. The plugin unpacks the CLI on its first start, which takes a few seconds, or a
minute or two on Windows, and it updates with the plugin. In Antigravity, the CLI is unpacked in the
plugin's data folder. A Studio CLI from the desktop app or from
npm is used instead when it is at least as recent. Like any Studio CLI outside the desktop app, it
downloads PHP from Automattic's CDN (`appscdn.wordpress.com`) when it first starts a site. It
connects to WordPress.com only for your WordPress.com sites, once you log in.

## Support

Read the [Studio documentation](https://wordpress.studio/docs/), report a problem in
[Automattic/studio](https://github.com/Automattic/studio/issues), or
[contact support](https://developer.wordpress.com/contact/).

## Telemetry

The plugin itself sends no telemetry. The Studio CLI sends anonymous usage events to Automattic
(Tracks), tied to a random install ID rather than to you or your WordPress.com account, plus
anonymous usage counters. To turn the usage events off, set `"analyticsOptOut": true`
in the `preferences` of `~/.studio/config.json`, or switch off analytics in the Studio desktop app's settings. See the
[privacy policy](https://automattic.com/privacy/) and the
[terms of service](https://automattic.com/tos/).
