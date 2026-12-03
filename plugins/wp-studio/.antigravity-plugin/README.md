# WordPress Studio

Build, design, and manage WordPress sites on your computer from Google Antigravity, with
[WordPress Studio](https://wordpress.studio/). Ask for a site and Studio creates it locally, asks
about the look and the layout with rendered previews, builds a block theme, and checks the result
visually. Publish it to WordPress.com when you are ready.

## What you can do

- **Build a site from a conversation.** Describe the site, pick a design direction and a layout
  from rendered previews, and Studio builds the block theme and the content.
- **Change a local site.** Add pages and sections, adjust the design, install plugins, and update
  content. Point at an element in the browser to say what to change.
- **Check a site.** Run a speed audit or an on-page SEO audit and get a list of what to fix.
- **Bring a site in.** Import a website from its URL into WordPress, or pull one of your
  WordPress.com sites to work on it locally.
- **Share and publish.** Create a preview link, or publish the site to WordPress.com.

## Before you start

- Google Antigravity on your computer. The plugin runs a local MCP server, so it works in the
  Antigravity app, the Antigravity CLI and the IDE, not in Remote Agents.
- Node.js 22 or later on your `PATH`. The plugin starts its server with `node`.

You don't need the WordPress Studio app, and you don't need a WordPress.com account for local
sites. To work on WordPress.com sites, create preview links, or publish, log in to WordPress.com
when the agent asks.

## Get started

1. Install the **WordPress Studio** plugin and start a new conversation.
2. Ask: **Build a WordPress site for my bakery on my computer.**

The first time the plugin starts, it sets up the WordPress Studio CLI, which takes a few seconds,
or a minute or two on Windows.

## Starter prompts

- "Build a WordPress site for my bakery on my computer."
- "Redesign the home page of my local Studio site."
- "Check the speed and SEO of my local site and tell me what to fix."

## What the plugin includes

One MCP server, `wordpress-studio`, which runs the WordPress Studio CLI on your computer, and these
skills:

| Skill                     | Use it to                                                   |
| ------------------------- | ----------------------------------------------------------- |
| `wordpress-studio`        | Start any work on a local WordPress site                    |
| `build-site`              | Build or redesign a whole site                              |
| `edit-manage-site`        | Change and manage a local Studio site                       |
| `edit-manage-remote-site` | Change and manage one of your WordPress.com sites           |
| `annotate`                | Point at elements in the browser and leave feedback on them |
| `liberate`                | Import a website from its URL into WordPress                |
| `need-for-speed`          | Audit a site's frontend performance                         |
| `rank-me-up`              | Audit a site's on-page SEO                                  |
| `taxonomist`              | Clean up a site's categories                                |
| `hosting-plans-helper`    | Answer questions about WordPress.com plans                  |
| `feedback`                | Send feedback to the WordPress Studio team                  |

## The Studio CLI

The plugin runs the WordPress Studio CLI of its own version. The plugin in Antigravity's
Marketplace is too small to carry it: the first time it starts, it downloads the CLI from that
version's [Studio release](https://github.com/Automattic/studio/releases) on GitHub and checks it
against the SHA-256 it carries. The CLI is unpacked in the plugin's data folder and updates with
the plugin. A Studio CLI from the WordPress Studio app or from npm is used instead when it is at
least as recent.

The CLI downloads PHP from Automattic's CDN (`appscdn.wordpress.com`) when it first starts a site.
It connects to WordPress.com only for your WordPress.com sites, once you log in.

## Telemetry

The plugin itself sends no telemetry. The Studio CLI sends anonymous usage events to Automattic
(Tracks), tied to a random install ID rather than to you or your WordPress.com account, plus
anonymous usage counters. To turn the usage events off, set `"analyticsOptOut": true` in the
`preferences` of `~/.studio/config.json`, or switch off analytics in the WordPress Studio app's
settings. See the [privacy policy](https://automattic.com/privacy/) and the
[terms of service](https://automattic.com/tos/).

## Help

- [Documentation](https://wordpress.studio/docs/mcp-on-studio/antigravity/)
- [Support](https://developer.wordpress.com/contact/)
- [Source](https://github.com/Automattic/studio)
