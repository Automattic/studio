# Live mode

## About this doc

How WordPress Studio lets the user work on their remote sites directly: the sidebar lists the hosted sites they choose, a chat works on one of them, and the preview shows it. It replaces the per-chat Local/Live switch, which pointed one chat at a local site's connected WordPress.com site.

## Decisions

- **Providers**: SSH sites and WordPress.com sites with hosting features, which the agent changes with WP-CLI and their files on the server, and the other WordPress.com sites, Pressable's among them, which it changes through `wpcom_request`. The plumbing names no provider.
- **Entry.** In **Add site → Existing site**, choose an account site, a saved SSH site or **Use SSH…**. Each site offers the actions it supports. Users can create or open a local copy, or work directly on the hosted site.
- **Which sites.** Signing in makes sites available in **Existing site**. Only sites the user chooses to work on directly appear as hosted sites in the sidebar.
- **Old Live chats.** Each chat from the old switch appears under its remote site.

## The experience

- **Sidebar.** A globe marks a local site and a cloud marks a hosted site. Staging and development sites also show their environment. Hovering shows the address and environment, with the local server status or hosting provider and a saved preview when available.
- **Chat.** Local and hosted sites keep separate chats. In an empty hosted chat, the composer shows where edits apply. It hides start, stop, auto-start and local skills.
- **Preview.** It shows the remote address. Reload, navigation, tabs, responsive sizes and Open in browser work as for a local site. Opening it signs it in to the site as its first administrator, through a plugin WordPress Studio installs over SSH ([The WordPress Studio plugin](wordpress-studio-plugin.md#signing-in-in-each-app)), so a private or coming-soon site shows its pages, and Admin and Annotate work. A site the preview can't sign in to, such as one whose plan has no SSH, shows as its visitors see it, with only the Browser tool; its dashboard opens from the site menu. There is no start, stop or restart.

## Architecture

### Identity

A live site is named `formatRemoteSite( provider, id )`, as in `wpcom:123`, where the UI keys a local site by its UUID: routes (`/sites/$siteId`, `/sites/$siteId/new`), pins, last visited, preview state and tabs. No UUID has a colon, so `isLiveSiteId` tells them apart. In the UI a live site is a `SiteDetails` with that id, its name and address, and `running: true`, so the preview's existing remote branch (`liveUrl`) shows it.

### Listing live sites

- `ProviderSitesInfo.live( site )` (`packages/providers/types.ts`) says whether the agent works on one of the provider's sites directly. WordPress.com's leaves out deleted sites, those the user can't manage, and Jetpack sites WordPress.com doesn't host.
- `useLiveSites` in `apps/ui/src/data/queries/use-live-sites.ts` shares the publish panel’s `listAccountSites` query and keeps sites that pass the provider’s `live` predicate and belong in the sidebar. For account sites, `listAccountSites` sets `inSidebar` by matching the provider, account and site ID. Older servers omit this flag and keep their previous behavior.
- WordPress Studio saves a hosted site in `remoteSites` when the user chooses **Work on live site** in **Add site → Existing site**. Creating a local copy saves its publishing connection separately. **Remove from sidebar** keeps that connection.

### Who a chat belongs to

- **Placement** has a remote variant, `{ kind: 'remote', siteId: '<provider>:<id>', siteName, url }` (`packages/common/lib/config/schema.ts`). Builds before it read it as no placement (`optional()` catches it), which the next rule recovers from.
- **Owner**: a chat whose latest `studio.site_selected` is remote belongs to that remote site, unless its placement is remote (`hydrateAiSessionSummaryWithPlacement`, `packages/agent/node/sessions/placement.ts`). This moves old Live chats to their remote sites without rewriting a file. Summaries carry the remote site the latest selection names (`selectedRemoteSiteId`).
- **Creating a chat**: `connector.createSession( undefined, { id, name, url } )`, through the IPC handler and `POST /sessions`, writes the remote placement and a `studio.site_selected` with `remoteSite` (`<provider>:<id>`) and `url`, which the agent works on (`createHydratedAiSession`). Old Live chats named their WordPress.com site with `remote` and `wpcomSiteId`; `remoteSiteIdOf` reads both.

### The agent

The active site names its remote site as `<provider>:<id>` (`SiteInfo.remoteSite`), and the turn's context states it with the provider's label and names its runbook for the agent to load, a skill whose frontmatter says `live:`: `edit-manage-ssh-site` (`live: server`) when the host opened the site's server, whatever its provider, or else the provider's own, `edit-manage-remote-site` (`live: wpcom`), with which the agent changes the site through `wpcom_request`. A provider without one gets the active site and no runbook.

### Chat members and replies

The chat header can add agents from registered chat agent runtimes. The composer's **To:** picker and `@` autocomplete address agents for one message without changing the roster. Without mentions, only agents with an `always` policy reply. The chat keeps its ordered roster in `studio.chat_members`. Older chats resolve their original site-agent selection, or default to WordPress Studio, without rewriting the transcript.

Each send records one human prompt. The responders run in roster order under the same turn and persist and stream replies with an author and the original input ID. A later responder starts only after the previous one finishes; stopping the turn or a failed reply stops the remaining responders. A chat with only the WordPress Studio agent keeps the same composer and transcript presentation.

A chat agent runtime owns its agents' turns (`ChatAgentRuntime` in `packages/agent/protocol/chat-agents.ts`). It gets the attributed transcript, the prompt and its author, and services such as the sign-in and active site through `host`, runs its own loop, streams Studio's turn events through `emit` and records its attributed entries through `append`. The runners (`apps/live/src/agent/runs.ts`, `apps/cli/commands/ai/index.ts`) only resolve the roster and call `runChatResponders` (`packages/agent/core/chat-agents/`), which picks the responders with `decideResponders`, runs them in order and follows the agents a reply mentions, to a depth of three. The `studio` runtime (`createStudioChatRuntime`) wraps Studio's Pi loop; each app supplies its model connection and Pi runtime. The `site` runtime (`createSiteChatRuntime` in `packages/providers/wpcom/`) talks to the site's agent over A2A itself, with the chat's ID as the A2A context. The apps register both at startup.

### Working on the server

A provider whose agent works on the site's own files offers `SitesServices.openLive`, which returns a `LiveSiteAccess`: WP-CLI, the site's files, and the folders the prompt names (the site's, and one for drafts the site doesn't serve). SSH's (`packages/providers/ssh/live.ts`) runs Studio's WP-CLI with the site's plugins and theme loaded, and the file operations as commands, over one connection. A turn leaves that connection open, and the next turn, which runs in a new CLI process, reuses it rather than signing in again. It belongs to the process that started the CLI: WordPress Studio, `studio ui`, or a CLI run in a terminal, each with connections of its own (`ownKeptSshConnections`). It closes when that process quits or a signal stops it, or once no turn has used it for 10 minutes. Every chat on the site shares it: a process that reaches the server while another signs in waits for that sign-in (a lock beside the socket) rather than signing in too. Opening a chat on the site, or coming back to its window, opens the connection ahead of the turn (`Connector.connectLiveSite`, which runs `studio code connect`), at most once a minute. Only signing in to the server counts as connecting (`LiveSiteOpenOptions.onConnecting`), not finding the connection still open: a turn that signs in sends `site.connecting` and says it is connecting rather than working. Opening a chat shows nothing while it connects ahead. WordPress.com's opens a site with hosting features the same way, over SSH with the key a push uses ([SSH sites](ssh-sites.md#live-mode)), turning SSH on for a site set to SFTP only, as a push does. It resolves undefined for a site whose plan has no SSH, whose chat works through `wpcom_request`.

A provider can also say what the user does before the agent works on one of its live sites (`ProviderSitesInfo.liveIssue`): the site's chat shows it in place of sending, with a link. WordPress.com's asks a site without hosting features to activate them.

- **A turn.** The runtime opens the active site through `host.openLiveSite` when the turn starts and closes it when the turn ends. Opening fails the turn with the provider's error, such as a key the server refused.
- **Tools.** pi's Read, Write, Edit, Ls and Glob take the access's operations, rooted at the site's folder, and Grep runs on the server. There is no Bash. Studio's tools that change a site reach it through one `SiteAccess` (`packages/agent/core/site-access.ts`): its files, WP-CLI, its address and how its pages sign in. `openSite` gives a local site's, or in a live chat the live site's, whatever site the call names, so `wp_cli`, `scaffold_theme`, `validate_blocks`, `generate_images`, `take_screenshot` and the audits work the same on both. Pages sign in to a live site with session cookies that WP-CLI makes for its first administrator, and end in 15 minutes. The tools that manage local sites (create, start, push, previews…) are unchanged, and `install_taxonomy_scripts` stays local: the taxonomist reads its exports from `/tmp`.
- **Safety.** Paths stay in the site's folder and the drafts folder, and WordPress itself (`wp-admin/`, `wp-includes/`, the root `wp-*.php` files with `wp-config.php`) is read-only.

**Writing a tool that changes a site.** Get the site from `openSite( context, nameOrPath )`, or from `openSiteOf( context, files )` when the call names files rather than a site, and use only what the returned `SiteAccess` offers: `files` (read, write, mkdir, type), `resolve` for a path from the site's folder, `wpCli`, `url`, `isRunning`, and `signIn` and `siteCertificate` for `openPage`. A tool that needs something more, such as listing a folder, adds it to `SiteAccess` and gives it to both kinds of site, with the live side added to `LiveSiteFiles` and implemented by each provider that offers `openLive`. Paths on a live site are POSIX paths on the server, so join them with `site.resolve`, not this computer's `path`. A live site has no shell on purpose: give a new operation its own method rather than a way to run commands. For another provider to offer live editing, implement `SitesServices.openLive` and list its sites with `ProviderSitesInfo.live`; the runtime and the tools need no change.

### Surfaces

Every WordPress Studio app offers direct access. The SSH form also requires local machine access.

A site that more than one app can open behaves the same in each: the preview, its tools and Annotate, the site's menu and the agent. The apps differ in which sites they offer (Studio Cloud, WordPress.com sites only; the SSH form, an app on the computer) and in where they keep chats and settings, not in what a site does once it's open. For now only Studio Cloud creates a new live site.

### In the browser

Studio Cloud is live mode with nothing else: `apps/ui` built as a static site (`build:live`), with `apps/live` as its backend in the page. Its host has no local machine, so every site is a WordPress.com site of the account.

- **SSH** is a client compiled to WebAssembly, which reaches the site's server through a WebSocket relay. Each browser has its own key, which never leaves it and which WordPress.com attaches to the site.
- **The agent** is the browser runtime of `@studio/agent`, in a worker the app's tabs share: a turn outlives the tab that started it and ends with the last one.
- **Chats** are written in the browser first and synced to the app's service, which is the record. A lease says which browser runs a chat; the others follow it and can't send until it ends.
- **The preview** frames the site, signed in as in the other apps.
- **A link** (`/?prompt=…`) fills the workspace composer. Sending creates a preview and starts its chat. Only a one-time ID travels through sign-in.
- **The service** sees the user's session, their chats and their settings. The WordPress.com token and the SSH key stay in the browser.

`apps/live/README.md` has the modules.

### What the per-chat switch left

Gone: `activeEnvironment` and `lastSelectedWpcomSiteId` on session summaries, `setSessionEnvironment` and `reconcileSessionEnvironment` with their IPC handlers and `POST /sessions/:id/environment`, `Connector.setSessionEnvironment`, the composer's Live chip and `/local` command, and the drafts' environment.

## Open questions

1. **Undo**: checkpoints that take back the agent's changes, on local and live sites alike.
2. **Finding a site** in a long account: a filter, or a search shared with the command palette.
3. **Tracks**: the site kind on chat events.
