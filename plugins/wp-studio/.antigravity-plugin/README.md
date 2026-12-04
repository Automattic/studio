# WordPress Studio plugin

Build, design, and manage WordPress sites from Google Antigravity, with
[WordPress Studio](https://wordpress.studio/). Ask for a site and WordPress Studio creates it on your
computer, asks about the look and the layout with rendered previews, builds a block theme, and
checks the result visually. Publish it to WordPress.com when you are ready.

## Install

Install the plugin, then start a new conversation.

Antigravity runs the plugin with the Node.js on your `PATH`, version 22 or later. The plugin runs
on your computer, so it works in the Antigravity app, CLI and IDE, not in Remote Agents.

## Use

Ask: **Build a WordPress site for my bakery.**

You can also ask to redesign your WordPress Studio site, or to publish your site to WordPress.com.

## The WordPress Studio CLI

The plugin runs the WordPress Studio CLI of its own version. The copy in Antigravity's marketplace is too
small to carry it: the first time it starts, it downloads it from that version's
[WordPress Studio release](https://github.com/Automattic/studio/releases) on GitHub and checks it against the
SHA-256 it carries. The plugin unpacks the CLI in its data folder on its first start, which takes a
few seconds, or a minute or two on Windows, and it updates with the plugin. A WordPress Studio CLI from the
desktop app or from npm is used instead when it is at least as recent. Like any WordPress Studio CLI outside
the desktop app, it downloads PHP from Automattic's CDN (`appscdn.wordpress.com`) when it first
starts a site. It connects to WordPress.com only for your WordPress.com sites, once you log in.

## Telemetry

The plugin itself sends no telemetry. The WordPress Studio CLI sends anonymous usage events to Automattic
(Tracks), tied to a random install ID rather than to you or your WordPress.com account, plus
anonymous usage counters. To turn the usage events off, set `"analyticsOptOut": true` in the
`preferences` of `~/.studio/config.json`, or switch off analytics in the WordPress Studio desktop app's
settings. See the [privacy policy](https://automattic.com/privacy/) and the
[terms of service](https://automattic.com/tos/).
