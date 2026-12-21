=== WordPress Studio ===
Contributors: automattic
Tags: studio, preview, ai, annotations
Requires at least: 6.0
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 1.2.1
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Shows this site in WordPress Studio, beside its chats.

== Description ==

WordPress Studio works on your site with you: you ask for changes in a chat and see the site beside it. This plugin lets WordPress Studio show the site signed in, and point at what to change.

* **Signing in.** WordPress Studio makes a one-time token with WP-CLI on your server, then swaps it for a session. The session's cookies are kept for WordPress Studio alone, not for other pages.
* **Showing the site.** Your site may be shown in a frame by the WordPress Studio app that signed in, and by no other page.
* **The preview.** In that browser, the site's pages get a small script that answers WordPress Studio: keyboard shortcuts, where the page is, and annotations. For annotations it runs the inspector and the capture library that the WordPress Studio app that signed in sends it, and code from no other page.

Visitors see no difference: the plugin does nothing for a browser that WordPress Studio didn't sign in. It sends nothing anywhere.

== Source code ==

The plugin is developed in the WordPress Studio repository, https://github.com/Automattic/studio, in `apps/wordpress-plugin`. Its script, `js/bridge.js`, is built from `packages/common/lib/preview-shortcuts-script.ts`.

== Changelog ==

= 1.2.1 =
* Renamed WordPress Studio.

= 1.2.0 =
* Annotations when WordPress Studio runs on your computer: the page runs the code the app sends rather than loading it from the app.

= 1.1.0 =
* Annotations in the preview.
* The page script answers only the WordPress Studio app that signed in.
