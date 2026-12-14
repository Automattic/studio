# Live mode

## About this doc

How WordPress Studio lets the user work on their remote sites directly: the sidebar lists the sites of their hosting accounts, a chat works on one of them, and the preview shows it. It replaces the per-chat Local/Live switch, which pointed one chat at a local site's connected WordPress.com site.

## Decisions

- **Providers**: SSH sites and WordPress.com sites with hosting features, which the agent changes with WP-CLI and their files on the server, and the other WordPress.com sites, Pressable's among them, which it changes through `wpcom_request`. The plumbing names no provider.
- **Entry**: a Remote sites group in the sidebar, after Sites and the user's sections, next to the local sites rather than behind a switch.
- **Which sites**: every site the account manages that the agent can work on, and the sidebar's pins and chats as for local sites. No filter for now.
- **Old Live chats**: a chat left on the old switch belongs to its remote site and shows under it in Remote sites.

## The experience

- **Sidebar.** The Remote sites group lists the account's sites in alphabetical order, each with its chats, once the user is signed in to an account with live sites, on a host that makes remote chats. A saved group order that predates it gets it after the group it follows by default, before Recent; the user can move it like any group. Pins, chat sorting and Recent apply to remote sites and their chats as to local ones. Custom sections, adding a site and sorting or reordering sites don't, since the account owns its sites and none of them stops.
- **Site menu.** In the sidebar row's context menu and the header: New chat, Open site, Open dashboard (in the user's browser), Copy address, and Pin. No start or stop, Publish, folder, terminal or editor.
- **Chat.** A chat on a live site works on that site only, and belongs to one side for good: there is no switching a chat between a local and a live site. The composer hides start, stop, auto-start and the local site's own skills.
- **Preview.** It shows the remote address. Reload, navigation, tabs, responsive sizes and Open in browser work as for a local site. It offers only the Browser tool: it isn't signed in to the host, so Admin would land on a login page, and the dashboard opens from the site menu instead. There is no start, stop or restart, and Annotate is off, since the inspector runs in a local site's pages.

## Architecture

### Identity

A live site is named `formatRemoteSite( provider, id )`, as in `wpcom:123`, where the UI keys a local site by its UUID: routes (`/sites/$siteId`, `/sites/$siteId/new`), pins, last visited, preview state and tabs. No UUID has a colon, so `isLiveSiteId` tells them apart. In the UI a live site is a `SiteDetails` with that id, its name and address, and `running: true`, so the preview's existing remote branch (`liveUrl`) shows it.

### Listing live sites

- `ProviderSitesInfo.live( site )` (`packages/providers/types.ts`) says whether the agent works on one of the provider's sites directly. WordPress.com's leaves out deleted sites, those the user can't manage, and Jetpack sites WordPress.com doesn't host.
- The list is the account's sites, `SitesServices.list` through `listAccountSites`, which the publish panel reads too: `useLiveSites` (`apps/ui/src/data/queries/use-live-sites.ts`) shares its query and keeps the sites `live` keeps. A provider without an account, such as SSH, has the sites the user keeps in live mode, in `remoteSites` in the config: those added with the "+" next to Search, which makes no local copy, and those connected in Add site with "Also work on it live" checked. Connecting a local site from Publish doesn't add one. "Remove from WordPress Studio" in its menu takes it out of live mode and leaves local sites connected to it as they are.

### Who a chat belongs to

- **Placement** has a remote variant, `{ kind: 'remote', siteId: '<provider>:<id>', siteName, url }` (`packages/common/lib/config/schema.ts`). Builds before it read it as no placement (`optional()` catches it), which the next rule recovers from.
- **Owner**: a chat whose latest `studio.site_selected` is remote belongs to that remote site, unless its placement is remote (`hydrateAiSessionSummaryWithPlacement`, `packages/agent/node/sessions/placement.ts`). This moves old Live chats to their remote sites without rewriting a file. Summaries carry the remote site the latest selection names (`selectedRemoteSiteId`).
- **Creating a chat**: `connector.createSession( undefined, { id, name, url } )`, through the IPC handler and `POST /sessions`, writes the remote placement and a `studio.site_selected` with `remoteSite` (`<provider>:<id>`) and `url`, which the agent works on (`createHydratedAiSession`). Old Live chats named their WordPress.com site with `remote` and `wpcomSiteId`; `remoteSiteIdOf` reads both.

### The agent

The active site names its remote site as `<provider>:<id>` (`SiteInfo.remoteSite`), and the turn's context states it with the provider's label and names its runbook for the agent to load, a skill whose frontmatter says `live:`: `edit-manage-ssh-site` (`live: server`) when the host opened the site's server, whatever its provider, or else the provider's own, `edit-manage-remote-site` (`live: wpcom`), with which the agent changes the site through `wpcom_request`. A provider without one gets the active site and no runbook.

### Working on the server

A provider whose agent works on the site's own files offers `SitesServices.openLive`, which returns a `LiveSiteAccess`: WP-CLI, the site's files, and the folders the prompt names (the site's, and one for drafts the site doesn't serve). SSH's (`packages/providers/ssh/live.ts`) runs Studio's WP-CLI with the site's plugins and theme loaded, and the file operations as commands, over one connection. A turn leaves that connection open, and the next turn, which runs in a new CLI process, reuses it rather than signing in again: it closes once no turn has used it for 10 minutes. Every chat on the site shares it: a process that reaches the server while another signs in waits for that sign-in (a lock beside the socket) rather than signing in too. Opening a chat on the site, or coming back to its window, opens the connection ahead of the turn (`Connector.connectLiveSite`, which runs `studio code connect`), at most once a minute. Only signing in to the server counts as connecting (`LiveSiteOpenOptions.onConnecting`), not finding the connection still open: then the chat and its Live button say Connecting, and a turn that signs in sends `site.connecting` and says it is connecting rather than working. WordPress.com's opens a site with hosting features the same way, over SSH with the key a push uses ([SSH sites](ssh-sites.md#live-mode)), turning SSH on for a site set to SFTP only, as a push does. It resolves undefined for a site whose plan has no SSH, whose chat works through `wpcom_request`.

A provider can also say what the user does before the agent works on one of its live sites (`ProviderSitesInfo.liveIssue`): the site's chat shows it in place of sending, with a link, as Add site → Connect does. WordPress.com's asks a site without hosting features to activate them.

- **A turn.** The runtime opens the active site through `host.openLiveSite` when the turn starts and closes it when the turn ends. Opening fails the turn with the provider's error, such as a key the server refused.
- **Tools.** pi's Read, Write, Edit, Ls and Glob take the access's operations, rooted at the site's folder, and Grep runs on the server. There is no Bash. Studio's tools that change a site reach it through one `SiteAccess` (`packages/agent/node/site-access.ts`): its files, WP-CLI, its address and how its pages sign in. `openSite` gives a local site's, or in a live chat the live site's, whatever site the call names, so `wp_cli`, `scaffold_theme`, `validate_blocks`, `generate_images`, `take_screenshot` and the audits work the same on both. Pages sign in to a live site with session cookies that WP-CLI makes for its first administrator, and end in 15 minutes. The tools that manage local sites (create, start, push, previews…) are unchanged, and `install_taxonomy_scripts` stays local: the taxonomist reads its exports from `/tmp`.
- **Safety.** Paths stay in the site's folder and the drafts folder, and WordPress itself (`wp-admin/`, `wp-includes/`, the root `wp-*.php` files with `wp-config.php`) is read-only.

**Writing a tool that changes a site.** Get the site from `openSite( context, nameOrPath )`, or from `openSiteOf( context, files )` when the call names files rather than a site, and use only what the returned `SiteAccess` offers: `files` (read, write, mkdir, type), `resolve` for a path from the site's folder, `wpCli`, `url`, `isRunning`, and `signIn` and `siteCertificate` for `openPage`. A tool that needs something more, such as listing a folder, adds it to `SiteAccess` and gives it to both kinds of site, with the live side added to `LiveSiteFiles` and implemented by each provider that offers `openLive`. Paths on a live site are POSIX paths on the server, so join them with `site.resolve`, not this computer's `path`. A live site has no shell on purpose: give a new operation its own method rather than a way to run commands. For another provider to offer live editing, implement `SitesServices.openLive` and list its sites with `ProviderSitesInfo.live`; the runtime and the tools need no change.

### Surfaces and older servers

Remote sites need nothing of the user's computer, so they work in the Desktop app, `studio ui` and Studio Cloud. A Studio Cloud machine on an older Studio doesn't make remote chats: `/api/version` reports `remoteChats` in its capabilities, which the `local` connector reads in `init()`, and without it the sidebar has no Remote sites group.

### What the per-chat switch left

Gone: `activeEnvironment` and `lastSelectedWpcomSiteId` on session summaries, `setSessionEnvironment` and `reconcileSessionEnvironment` with their IPC handlers and `POST /sessions/:id/environment`, `Connector.setSessionEnvironment`, the composer's Live chip and `/local` command, and the drafts' environment.

## Open questions

1. **Signing the preview in.** The preview and `take_screenshot` (anonymous) see a private or coming-soon site's gate, and the site's admin asks for a login. A login in the Desktop app's preview lasts; in `studio ui` the preview frames the site, and WordPress.com's login page refuses that. Should the preview and screenshots sign in with the Studio token? A provider that can would say so through `sites.live`, then an object with the site filter and what its preview offers, such as Admin.
2. **Annotate on live sites**, which needs the inspector in a remote page.
3. **Undo**: checkpoints that take back the agent's changes, on local and live sites alike.
4. **Finding a site** in a long account: a filter, or a search shared with the command palette.
5. **Tracks**: the site kind on chat events.
