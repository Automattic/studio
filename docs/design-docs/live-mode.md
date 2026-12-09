# Live mode

## About this doc

How WordPress Studio lets the user work on their remote sites directly: the sidebar lists the sites of their hosting accounts, a chat works on one of them, and the preview shows it. It replaces the per-chat Local/Live switch, which pointed one chat at a local site's connected WordPress.com site.

## Decisions

- **Providers**: WordPress.com sites, Pressable's among them, since the agent changes those through `wpcom_request`. The plumbing names no provider, so SSH can follow once the agent can run commands on an SSH site.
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
- The list is the account's sites, `SitesServices.list` through `listAccountSites`, which the publish panel reads too: `useLiveSites` (`apps/ui/src/data/queries/use-live-sites.ts`) shares its query and keeps the sites `live` keeps.

### Who a chat belongs to

- **Placement** has a remote variant, `{ kind: 'remote', siteId: '<provider>:<id>', siteName, url }` (`packages/common/lib/config/schema.ts`). Builds before it read it as no placement (`optional()` catches it), which the next rule recovers from.
- **Owner**: a chat whose latest `studio.site_selected` is remote belongs to that remote site, unless its placement is remote (`hydrateAiSessionSummaryWithPlacement`, `packages/agent/node/sessions/placement.ts`). This moves old Live chats to their remote sites without rewriting a file. Summaries carry the remote site the latest selection names (`selectedRemoteSiteId`).
- **Creating a chat**: `connector.createSession( undefined, { id, name, url } )`, through the IPC handler and `POST /sessions`, writes the remote placement and a `studio.site_selected` with `remoteSite` (`<provider>:<id>`) and `url`, which the agent works on (`createHydratedAiSession`). Old Live chats named their WordPress.com site with `remote` and `wpcomSiteId`; `remoteSiteIdOf` reads both.

### The agent

The active site names its remote site as `<provider>:<id>` (`SiteInfo.remoteSite`), and the system prompt states it with the provider's label. A provider's runbook is the skill whose frontmatter says `live: <provider>`, which the system prompt inlines for that provider's sites: `edit-manage-remote-site` (`live: wpcom`), with which the agent changes the site through `wpcom_request`. A provider without one gets the active site and the rule to confirm big changes, and no runbook.

### Surfaces and older servers

Remote sites need nothing of the user's computer, so they work in the Desktop app, `studio ui` and Studio Cloud. A Studio Cloud machine on an older Studio doesn't make remote chats: `/api/version` reports `remoteChats` in its capabilities, which the `local` connector reads in `init()`, and without it the sidebar has no Remote sites group.

### What the per-chat switch left

Gone: `activeEnvironment` and `lastSelectedWpcomSiteId` on session summaries, `setSessionEnvironment` and `reconcileSessionEnvironment` with their IPC handlers and `POST /sessions/:id/environment`, `Connector.setSessionEnvironment`, the composer's Live chip and `/local` command, and the drafts' environment.

## Open questions

1. **Signing the preview in.** The preview and `take_screenshot` (anonymous) see a private or coming-soon site's gate, and the site's admin asks for a login. A login in the Desktop app's preview lasts; in `studio ui` the preview frames the site, and WordPress.com's login page refuses that. Should the preview and screenshots sign in with the Studio token? A provider that can would say so through `sites.live`, then an object with the site filter and what its preview offers, such as Admin.
2. **Annotate on live sites**, which needs the inspector in a remote page.
3. **SSH sites**, once the agent can run WP-CLI on them.
4. **Finding a site** in a long account: a filter, or a search shared with the command palette.
5. **Tracks**: the site kind on chat events.
