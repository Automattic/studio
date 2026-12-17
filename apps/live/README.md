# @studio/live

Studio Cloud's backend, in the browser. It serves the `live` target of `apps/ui` (`npm -w @studio/ui run dev:live`, `build:live`): a static app with no server of Studio's behind it, whose sites are the user's WordPress.com sites and whose agent runs in the user's browser.

```
src/
  auth.ts         the WordPress.com sign-in: the token stays in this browser
  service.ts      the app's own service: chats, settings and tickets, by its session cookie
  sites.ts        the account's sites and the ones made here, which start as previews
  ssh.ts          a live site on its server: an SSH client in WebAssembly, through a relay
  preview.ts      the plugin and one-time token that sign the preview pane in to a site
  chats.ts        chats: entries in IndexedDB first, synced to the service, one runner by lease
  agent/          the agent's browser runtime (`@studio/agent/browser`) over those sites and chats
  backend.ts      the calls the app makes: chats, runs, the preview
  worker.ts       the shared worker all the app's tabs use
  client.ts       how a page reaches the backend
```

## How it works

- **Sites** are WordPress.com's. A new site is a preview, as the Desktop app's are, that WordPress.com makes as a new WordPress site with nothing imported, marked as made here (`cloud:<id>`) and asked to take the app's SSH key before it is launched (`temporary_ssh`); WordPress.com's list is the only record of the sites. A new site can start from a Blueprint of the Library, which Studio's Blueprint runner applies on the site's server (`src/blueprint.ts`). The sidebar shows the sites the user added, as live mode does in the Desktop app: the ones made here and the account's existing sites picked in Add site, whose ids are a setting all their browsers share. A site with hosting features is worked on live, on its server: WP-CLI and its files over SSH.
- **Starter sites** are what a new site with no Blueprint becomes (`src/starter.ts`): a preview made without SSH, given the MCP Adapter, the AI plugin and Code Snippets through WordPress.com's plugin API, a theme, one snippet (`src/starter-snippet.ts`) put there with Code Snippets' REST API, and starter content. The snippet exposes WordPress's and the AI plugin's abilities to MCP, adds Studio's own (a request to any REST route, PHP run once, the site's snippets), and signs the preview pane in. From then on the app and the agent reach the site only through its own MCP server, with an application password each browser makes with the WordPress.com token, through the same-origin `/site-mcp` route (`src/site-mcp-function.ts`): the agent gets the server's tools in place of WP-CLI and the file tools, and the `edit-manage-mcp-site` runbook.
- **The agent** runs in a shared worker, so a turn outlives the tab that started it and ends with the last tab. It uses the tools, skills and prompt of `@studio/agent`, through the site's `LiveSiteAccess`. Pages (screenshots, design inspection, block validation) open in a hosted browser, as jobs sent to the edge Worker.
- **SSH** is a client compiled to WebAssembly, loaded from `/ssh/` on first use, which reaches `ssh.wp.com` through a WebSocket relay. Each browser has its own key, which never leaves it, attached to the site through WordPress.com. A site's connection stays open after a turn, for the next turn, the site's other chats and its preview, and closes once unused for 10 minutes, when the site leaves the sidebar, or at sign-out; one that dropped is opened again at the next command. Commands run in one shell kept on the server (`shellServer` in `@studio/providers`), rather than in an SSH session each.
- **Chats** are written to IndexedDB, then synced to the service, which is the record. A lease says which browser runs a chat; the others follow it by polling and can't send until it ends. A turn whose runner is gone shows as stopped.
- **The preview pane** frames the site. A small plugin, written over SSH, swaps a one-time token WP-CLI makes for a session whose cookies the browser keeps for the app alone, and lets that app frame the site, its admin included.

Where a shared worker can't load or reach the app's own server, as on `localhost` in some browsers, the page runs the backend itself.

## Running it

The service, the relay, the hosted browser and the SSH client's source are in the `studio-cloud` repository (`live/`, `edge/`, `ssh-wasm/`; see its `docs/browser-prototype.md`).

```
npm run dev:live                 # in studio-cloud: the service, on 3461
npm -w @studio/ui run dev:live   # the app, on http://localhost:3456
```

`STUDIO_LIVE_SERVICE` points the app's dev server at another service.

## Tests

`npm test -- --project live`. The behavior the app shows is tested in `apps/ui` over the fake connector.
