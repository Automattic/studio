# The WordPress Studio plugin

## About this doc

How WordPress Studio's plugin for remote sites grows from the file WordPress Studio writes over SSH to sign its preview in, into a plugin in the WordPress.org directory: one that users find and install themselves, that connects their site to WordPress Studio, and that later lets WordPress Studio work on sites with no SSH.

It covers remote sites only. Local sites keep their mu-plugins (`packages/common/lib/mu-plugins.ts`), for the reasons under [Two plugins](#two-plugins-one-bridge).

## Decisions

- **One plugin for remote sites**, released on WordPress.org and installed by WordPress Studio over SSH from the same build.
- **Phases.**
  1. The plugin becomes a real plugin folder in this repository and carries the page bridge with the annotation inspector. Annotate works on live sites.
  2. It is released on WordPress.org with a connect screen in wp-admin: a way in to WordPress Studio for a site that SSH can reach.
  3. Sites without SSH: the plugin gives the agent its access to the site. This is a long-term goal, and phases 1 and 2 shouldn't rule it out.
- **The local mu-plugins stay as they are.** Only the page bridge is shared.

## Today

The plugin, `studio-live-preview`, is in `apps/wordpress-plugin/`. Every WordPress Studio app installs it in the site's `wp-content/plugins/` over SSH and activates it with WP-CLI when a live site's preview opens (`previewSignInUrl` in `packages/common/sites/live-preview.ts`): Studio Cloud in the browser, and the Desktop app and `studio ui` through `studio code sign-in-preview`. It does three things:

- **Signs the preview in.** WP-CLI stores a one-time token for the site's first administrator and the app's origin, or the site's own for the Desktop app, whose webview shows the site itself rather than in a frame. The plugin swaps it for a session in partitioned cookies, which the browser keeps for the app alone, and a signed `studio_live_app` cookie that names the app.
- **Lets only that app frame the site**: `frame-ancestors <app origin>`, with core's same-origin framing headers removed from wp-admin and the login screen.
- **Prints the page bridge** (`PREVIEW_SHORTCUTS_SCRIPT` from `@studio/common`), for that session only. It reports the admin bar and navigation to the app, takes the app's sign-in request, passes Cmd-K to it and runs Annotate.

## Two plugins, one bridge

The local mu-plugins and the remote plugin both put the bridge in the site's pages, and share nothing else.

- **They trust different things.** The mu-plugins trust the computer: `0-auto-login.php` signs in a request from `localhost` with no token, and `0-studio-admin-api.php` opens an API guarded by a file on disk. The remote plugin is on a public site and trusts only a token WP-CLI or an administrator made, and the app's origin.
- **Where they live keeps them apart.** The mu-plugins sit in `~/.studio/mu-plugins/`, outside the site's folder, so a push, an export or a commit never carries them. A plugin in `wp-content/plugins/` is part of the site: merged, the local-only code would go to the server with the next push.
- **Most of their code is unrelated.** The mu-plugins handle permalinks, HTTPS behind the proxy, the mail sender, Jetpack modules and error capture; the plugin handles sign-in and framing.

The bridge is one module in `@studio/common` (`preview-shortcuts-script.ts`) that both print, in a `<script>` whose `data-host-origins` lists the origins it answers, as the inspector it loads reports the page's text and markup: any port of this computer for a local site (`LOCAL_HOST_ORIGINS`, as for framing WP Admin), and the app named by `studio_live_app` for a remote one.

## Phase 1: the plugin and Annotate

Annotate came first, since it is what users see and it tested the riskiest part, the capture.

### Source and build

`apps/wordpress-plugin/` holds the plugin as WordPress.org takes it, less its script: the PHP file and `readme.txt`. The bridge stays in `@studio/common`, where the local mu-plugin prints it inline, and the plugin prints it from `js/bridge.js`:

- **The apps** write `js/bridge.js` and the PHP file over SSH, the PHP file last, so a copy cut short keeps its old version and is replaced at the next sign-in.
- **`npm run wordpress-plugin:bundle`** writes the same files to `standalone-bundles/studio-live-preview-<version>.zip`, the zip WordPress.org gets. The bridge is unminified, since WordPress.org asks for readable code, and `readme.txt` says where its source is.

The plugin keeps the `studio-live-preview` slug until WordPress.org agrees to a name (open question 2). PHPCS and PHP tests come with phase 2, when the plugin grows a connect screen; today it is one file, and `live-preview.test.ts` tests how it is installed.

### Versions

The app installs its copy only when the site's is missing or older than `MIN_PLUGIN_VERSION`, the oldest whose bridge it can drive. It reads the version from the `Version:` header of the copy on the server, before signing in:

- **Older than the minimum**: the app installs its bundled copy over SSH.
- **The minimum or newer**, an update from WordPress.org or a newer app's copy: the app leaves it.
- **Pull and push**: a pull brings the plugin into the local copy, and a push replaces plugin folders whole, so pushing an old pull can downgrade the server's copy. The version check at the next sign-in puts it back.

A change to the plugin bumps its `Version:` header and `readme.txt`'s `Stable tag:`, which a test keeps equal. A change the app relies on, such as a new bridge message, raises `MIN_PLUGIN_VERSION` too.

Phase 2 adds what a site without SSH needs: the plugin reports its version in the bridge's `init` reply, for the app to ask the user to update a copy it can't replace. A copy installed from WordPress.org could then be updated with `wp plugin update` rather than overwritten, and moving to the WordPress.org slug removes the old `studio-live-preview` folder.

### Annotate on live sites

The inspector (`packages/agent/protocol/inspector/page-script.ts`) builds for several transports: console messages for the Desktop app's webview, a CDP binding for `open_annotation_browser`, and a DOM event for a frame (`FRAME_INSPECTOR_SCRIPT`), which the design system view loads into its own frame. A site page's bridge loads that same script into the page and passes its messages on:

- **Loading**: after each page load, `FrameSurface` sends `studio:inspector:load` with the script's address and its code, which the app fetches from its own build (`frame-inspector-plugin.ts` emits the script, and the capture library, as assets). The bridge runs the code from a `blob:` address in the page's own origin, and only for an address on the origin it answers, so the page runs the app's own inspector, never a stale copy, and the plugin needs no change when the inspector does. It doesn't load the address itself: in `studio ui` the app is on this computer, and browsers keep a page on the internet from loading scripts from it.
- **Page to app**: the inspector reports through `FRAME_INSPECTOR_EVENT`, which the bridge posts to the host as `studio:inspector:event`. The host parses it as it parses the webview's console messages.
- **App to page**: `studio:inspector:command` messages, which the bridge dispatches as `INSPECTOR_COMMAND_EVENT`.
- **The frame**: `FrameSurface` takes the inspector props `WebviewSurface` has (`useFrameInspector`), so `use-annotation-tools` drives either. A page whose bridge never answers, such as a live site whose plan has no SSH and so no plugin, never reports ready, and Annotate stays off with "This page can't be annotated".
- **The crop**: the Desktop app captures with Electron's `capturePage`. In a frame, the app sends the bridge `html-to-image`, the library the design system view captures with, and the bridge draws the selected area of the page's `<body>` and posts the PNG back (`studio:inspector:capture`). The host strokes the drawing over it, as for the design system (`captureFrameSelection`). Elements fixed to the viewport show where they sit in the document, not where they are on screen, and images from another domain without CORS headers come out blank.
- **Which sites**: `canAnnotateSite` replaces the `annotatePreview` capability. Every local site's pages carry the bridge, and a live site's preview takes the inspector once it signs in: in a frame from the plugin's bridge, and in the Desktop app's webview by injection, as for a local site. A live site whose preview can't sign in, such as one whose plan has no SSH, has Annotate off in every app.

The same bridge brings Annotate to local sites in `studio ui`, whose preview is a frame too.

### Signing in in each app

A live site's preview signs in the same way in every app, and once signed in offers WP Admin and Annotate (`useLivePreviewSignIn`):

- **Studio Cloud and `studio ui`** frame the site, so the sign-in names the app's origin, and a hidden frame loads the address: the browser keeps the partitioned cookies for frames of the site in that app.
- **The Desktop app** shows the site in a webview, a page of its own rather than a third-party frame. The sign-in names the site's own origin, and a hidden webview in the preview's session (`persist:site-preview`) loads the address, so the cookies, partitioned by the site itself, reach the preview's webview.

Only sites the user chose to work on live have a preview, so only they get the plugin. The site picker in the add-site dialog says so under its search, above the sites: working on a site live adds the WordPress Studio plugin so the preview shows it signed in.

## Phase 2: WordPress.org and the connect screen

Released on WordPress.org, the plugin is installed by the user from wp-admin before WordPress Studio knows the site. It needs a screen to start from:

- **Connect.** **Tools → WordPress Studio** explains what WordPress Studio does with the site and offers **Open in WordPress Studio**. That opens the app (Studio Cloud, or the Desktop app through `wp-studio://`) with the site's address and a one-time code. The app connects the site the way it does today:
  - **A WordPress.com site** in the signed-in account: through the account, with the key a push uses.
  - **A site SSH can reach**: the SSH form, filled in with what the plugin knows, the WordPress folder above all, which is the field users find hardest. SSH sites need the computer, so this one opens in the Desktop app or `studio ui`.
- **Sign-in without WP-CLI.** An administrator on the connect screen approves the app's origin, as core's **Authorize application** screen approves an application. The plugin then makes the one-time token itself, so signing the preview in doesn't need WP-CLI. Phase 3 builds on this.
- **In the site.** An **Annotate in WordPress Studio** item in the admin bar, shown to administrators of a connected site, opens the page in the app's preview with Annotate on.
- **Disconnect** forgets the app's origin and ends its sessions.

### WordPress.org rules this has to meet

- **Nothing leaves the site before the user connects**, and no tracking without opt-in.
- **Code from our servers.** The bridge ships in the plugin and loads the inspector from the app the user connected. The guidelines allow a service's own scripts loaded from that service; the review team has to agree that this is one.
- **No dashboard takeover**: one screen and one admin bar item for connected sites, no notices.
- **A service plugin**: what WordPress Studio is and what the connection sends are in `readme.txt`.
- **The name.** The directory restricts "wordpress" in slugs and names, which clashes with **WordPress Studio** as the name users see. The review team has to agree to a name and slug before the first release.

## Phase 3: sites without SSH

Most WordPress sites are on hosts without SSH, or with SSH their owners never set up. For those, the plugin is the agent's way into the site: a `LiveSiteAccess` backed by the plugin's REST endpoints rather than a shell. The agent's tools already reach a site only through `SiteAccess` (see "Working on the server" in [Live mode](live-mode.md#working-on-the-server)), so a provider for these sites needs no change to the runtime or the tools.

- **Authentication**: an Application Password made through core's `authorize-application.php`, which returns to the app. Studio Cloud keeps it in the browser, as it keeps its SSH key. The endpoints also require `manage_options` and a connection approved on the connect screen.
- **Files**: endpoints for each `LiveSiteFiles` operation (read, write, remove, mkdir, type, list, glob, grep), held to the rules SSH live sites follow: paths inside the site's folder, and WordPress itself read-only.
- **WP-CLI** is the hard part. Many shared hosts turn off `proc_open`, and WP-CLI isn't built to run inside a web request. Candidates, to try in this order:

  - running Studio's WP-CLI phar where the host allows it;
  - the operations the tools use most (posts, options, themes, plugins, cache), each an endpoint of its own;
  - the Abilities API, where the site's WordPress has it.

  Whichever it is, there is no endpoint that runs arbitrary PHP: no `wp eval`, and no shell, as on SSH sites. That limits what the agent can do there, and it is what makes the plugin acceptable on WordPress.org and to the site's owner.

- **The preview** works as in phase 2.

## Phases at a glance

| Phase | Ships                                                                                                 | Who it reaches                                                                                       |
| ----- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1     | Plugin folder and build, versions, `postMessage` inspector, in-page crop, bridge locked to one origin | Signed-in live previews with Admin and Annotate in every app; Annotate on local sites in `studio ui` |
| 2     | WordPress.org release, connect screen, admin bar item, sign-in without WP-CLI                         | Site owners who find the plugin in wp-admin, for sites SSH can reach                                 |
| 3     | REST-backed `LiveSiteAccess` and a provider for it                                                    | Sites without SSH                                                                                    |

## Open questions

1. **Capture quality.** How faithful `html-to-image` is on real themes, with fonts and images from other domains (Google Fonts, Photon), and elements fixed to the viewport.
2. **Name and slug** on WordPress.org.
3. **Phase 3's WP-CLI**: which of the candidates covers enough of what the tools do, and on how many hosts.
4. **Studio Cloud for sites SSH can reach outside WordPress.com.** SSH sites need the computer today (the provider's form is `hostOnly`). Phase 2 sends them to the Desktop app; Studio Cloud could reach them through its WebSocket relay too.
