# @studio/live

Studio Cloud's backend, in the browser. It serves the `live` target of `apps/ui` (`npm -w @studio/ui run dev:live`, `build:live`): a static app with no server of Studio's behind it, whose sites are the user's WordPress.com sites and whose agent runs in the user's browser.

```
src/
  auth.ts         the WordPress.com sign-in: the token stays in this browser
  service.ts      the app's own service: chats, settings and tickets, by its session cookie
  settings.ts     the user's settings, kept by the service for all their browsers
  user-settings.ts  what those settings hold: instructions, skills, preferences, the sidebar's sites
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
- **The agent** runs in a shared worker, so a turn outlives the tab that started it and ends with the last tab. It uses the tools, skills and prompt of `@studio/agent`, through the site's `LiveSiteAccess`. Pages (screenshots, design inspection, block validation) open in a hosted browser, as jobs sent to the edge Worker.
- **SSH** is a client compiled to WebAssembly, loaded from `/ssh/` on first use, which reaches `ssh.wp.com` through a WebSocket relay. Each browser has its own key, which never leaves it, attached to the site through WordPress.com. A site's connection stays open after a turn, for the next turn, the site's other chats and its preview, and closes once unused for 10 minutes, when the site leaves the sidebar, or at sign-out; one that dropped is opened again at the next command. Commands run in one shell kept on the server (`shellServer` in `@studio/providers`), rather than in an SSH session each.
- **Chats** are written to IndexedDB, then synced to the service, which is the record. A lease says which browser runs a chat; the others follow it by polling and can't send until it ends. A turn whose runner is gone shows as stopped.
- **The preview pane** frames the site. The plugin in `apps/wordpress-plugin`, installed over SSH when the site has no copy as new as the app needs, swaps a one-time token WP-CLI makes for a session whose cookies the browser keeps for the app alone, and lets that app frame the site, its admin included.

Where a shared worker can't load or reach the app's own server, as on `localhost` in some browsers, the page runs the backend itself.

## What leaves the browser

- **To WordPress.com**: the sign-in token, on every call the app makes for the user (sites, AI, the SSH key it attaches to a site).
- **To the app's service**: the session cookie, chats and settings. It never sees the WordPress.com token or the SSH key.
- **To the relay**: the SSH connection's encrypted bytes.
- **Kept in the browser**: the token (`localStorage`), the SSH key and a copy of chats and settings (IndexedDB).

A setting has one module that reads and writes it (`user-settings.ts`): the app's pages write through it, and the worker reads through it at the start of each turn, since each JavaScript context keeps its own copy.

## Running it

The service, the relay, the hosted browser and the SSH client's source are in the `studio-cloud` repository (`live/`, `edge/`, `ssh-wasm/`).

```
npm run dev:live                 # in studio-cloud: the service, on 3461
npm -w @studio/ui run dev:live   # the app, on http://localhost:3456
```

`STUDIO_LIVE_SERVICE` points the app's dev server at another service.

## Tests

`npm test -- --project live`. The behavior the app shows is tested in `apps/ui` over the fake connector with `localMachine: false`; the `live` connector itself only maps `Connector` to this package. CI builds the app (`build:live`) in the Lint job, and lint keeps Node imports out of `src/`.
