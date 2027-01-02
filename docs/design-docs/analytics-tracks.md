# Analytics: Tracks

## About this doc

This document describes how WordPress Studio records usage analytics with Automattic **Tracks**, how it
relates to the existing **MC Stats** system, the anonymous identity and opt-out model, and the catalog
of events we send. Keep the event catalog at the bottom up to date whenever an event is added or
changed.

The classic renderer (Studio Classic, `ui_version: v1`) was removed in October 2026. Mentions of Classic
below describe where its events came from, which still matters for reading older data.

## Context

Historically Studio has only had **MC Stats** (`bumpStat`) — anonymous counters incremented per event,
with no user identity and no event properties beyond a group/stat pair (see
`packages/common/lib/bump-stat.ts`). That's fine for coarse headcounts but can't express funnels,
cohorts, or properties like "which importer was used".

**Tracks** is Automattic's structured event system (used by Calypso, Jetpack, WooCommerce, etc.).
Events have a name and an arbitrary property bag, tied to an anonymous or authenticated identity.

We are adopting Tracks **alongside** MC Stats, not as a replacement:

- Both systems run in parallel so we can validate that the numbers agree.
- Later, the MC Stats **site-operation** counters (create/import/export) may be removed once Tracks
  dashboards are established.
- The MC Stats **launch** counters stay permanently as a simple headcount ping.

> **Coupling to watch when removing MC Stats:** the `studio_app_launch` event derives `is_first_launch`
> from the MC Stats `lastBumpStats` field (a durable pre-existing marker, so it's accurate for both
> existing users and fresh installs today). If the MC Stats launch bumps are ever removed, in the same
> change migrate this signal to another durable per-install marker (e.g. `sentryUserId`) or a dedicated
> flag — and rename it to reflect the new source — otherwise `is_first_launch` will silently report
> `true` on every launch.

## High level approach

The pieces mirror the MC Stats layering:

| Layer                  | File                                              | Responsibility                                                                                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared core            | `packages/common/lib/record-tracks-event.ts`      | Pure, environment-agnostic URL builder + fire-and-forget pixel sender. No config/opt-out logic. No-ops in dev and in test, CI and E2E runs (`isAutomatedRun` in `analytics-environment.ts`, which MC Stats' `bump-stat.ts` shares).                                  |
| Desktop wrapper        | `apps/studio/src/lib/tracks.ts`                   | Single entry point for the desktop (Main process). Enforces the opt-out, sends only from a packaged app, attaches common props including `channel` and `ui_version` (always `v2`).                                                                                   |
| CLI wrapper            | `apps/cli/lib/tracks.ts`                          | Single entry point for the CLI **and** the `studio ui` server, which is bundled into it. Enforces the opt-out **and** the build-time `__ENABLE_CLI_TELEMETRY__` switch. Resolves origin from `STUDIO_TRACKS_ORIGIN` and adds it to every event.                      |
| WordPress Studio Cloud | `apps/live/src/tracks.ts`                         | Single entry point for WordPress Studio Cloud's page and its agent worker. Records signed-in users only, linked to their account, enforces the opt-out kept in WordPress Studio Cloud's synced settings, and sends only from a production build that no test drives. |
| Identity + opt-out     | `packages/common/lib/install.ts`, `auth-token.ts` | `identifyTracksEvent()`, `isAnalyticsOptedOut()`, `isAutomatticianFromToken()`. Persisted in `config.json`.                                                                                                                                                          |

Events are sent as a **pixel GET** to `https://pixel.wp.com/t.gif` with query params. The reserved
Tracks pixel params the core builder attaches are:

- `_en` — event name (snake*case, `studio*` prefix)
- `_ut` + `_ui` — identity: `anon` + the install UUID, or `wpcom:user_id` + the WordPress.com user
  id once the account is linked (see note below)
- `_ts` — timestamp (ms)
- one query param per event property (all values coerced to strings)

The reserved `_`-prefixed params are a fixed set owned by the Tracks libraries.

**Identity follows the WordPress.com login, going forward only.** An event is attributed to the
WordPress.com account (`_ut=wpcom:user_id`, the user id) when all of these hold, and is anonymous
(`_ut=anon`, the install UUID) otherwise:

- a valid auth token is stored (logged in);
- the person has seen that usage statistics are linked (`preferences.usageNoticeSeen`, see below).

This holds on every `channel` but `studio-cloud`, whose events are always linked (see below), the
standalone CLI and `studio mcp` included. `studio mcp` has no
terminal to show the notice in, so its events are linked only once the notice was seen in a Studio
app or the CLI on that computer.

A linked event never carries the install UUID, so the install's anonymous events, earlier or later,
can't be joined to the account. The same goes for the random ids that join events to each other
(`site_id`, `preview_id`, `ai_session_id`, `journey_id`, `auth_attempt_id`, `attempt_id`, `turn_id`, `draw_id`). On
a linked event each is replaced by an HMAC of it and the user id under `install.accountTracksKey`, a
random secret that never leaves the computer. One account's linked events still join each other, but
never an anonymous event or another account's on the same computer.
`journey_started_at` is dropped from linked events. `identifyTracksEvent()`
(`packages/common/lib/install.ts`) is the single place this is decided; both wrappers call it.

Set the `STUDIO_DEBUG_TRACKS` env var to log the exact pixel URL for each event. Note this only helps
where the sender actually runs — see Testing below for what fires in which build.

## Identity and opt-out

- **Anonymous install UUID.** Generated on first event and stored as `install.analyticsId` in
  `config.json`. Because the desktop app and the CLI read the same file, both attribute
  events to the same install. It is only ever sent on anonymous events.
- **WordPress.com user id.** The identity of linked events (above). No email, display name or other
  account detail is attached. Logging out returns the install to its anonymous id.
- **Usage notice seen.** `preferences.usageNoticeSeen` in `config.json`, shared by every app and the
  CLI. Until it is set, logged-in events stay anonymous. It is set when someone finishes onboarding
  (`writeOnboardingCompleted`, whose welcome dialog explains it), when someone turns usage
  statistics back on (`writeUserPreferences`; the setting explains it), or, for people who were
  using Studio before this, when they dismiss the one-time "Usage data and your account" notice
  (`apps/ui/src/features/onboarding/usage-notice/`), with either button. The notice is due
  (`readUsageNoticePending`) when `usageNoticeSeen` isn't set, usage statistics are on, and the
  person is past onboarding: `onboardingCompleted` is set or they have a site, since people who had
  sites before that flag existed never got it. People who turned usage statistics off are skipped;
  nothing is linked for them. The notice is shown in the Desktop app and `studio ui` whether or not the person is logged in, and waits for the Welcome,
  Settings and Add site dialogs and the guides; the guides wait for it in turn. "Open Settings" and
  the Settings link open General focused on the usage statistics toggle.
  The standalone CLI shows its own one-time notice (`apps/cli/lib/usage-notice.ts`) to someone
  logged in: a stderr banner before the command, or a line in the Studio Code UI.
  `studio auth login` and the "Log in now?" prompt show it before the login, so the login event is
  linked. It counts as seen only when someone could read it, so not when a Studio app runs the CLI
  or without a terminal (scripts, agents, `studio mcp`), where it waits for the next visible run.
- **Opt-out.** `preferences.analyticsOptOut` in `config.json` (absent/false = opted **in**; analytics default ON).
  Enforced in both wrappers before any send. The user controls it from Settings → Preferences and the
  onboarding screen, in both the desktop app and `studio ui`: it is the `analyticsEnabled` preference,
  written by `writeUserPreferences` (`packages/common/lib/user-settings/user-preferences.ts`).
  `studio telemetry on|off|status` does the same from the terminal, and is what the CLI's usage
  notice points to.
- **What opt-out does _not_ affect.** MC Stats (aggregate headcount, not behavioral) and Sentry (crash
  reports, not analytics) keep sending. Only Tracks stops.
- **`--avoid-telemetry`.** This existing CLI flag is unrelated to the Tracks opt-out. It prevents the
  MC-Stats launch counters from being double-counted when the desktop spawns the CLI. Tracks
  `studio_site_start` is intentionally **not** suppressed by it: the only thing that stops it is the
  Tracks opt-out (`analyticsOptOut`). **For data consumers:** every site start is counted once, whether
  it originated in a UI (`channel=studio-ui`) or the standalone CLI (`channel=studio-cli`) — app-spawned
  CLI runs are _not_ excluded despite carrying `--avoid-telemetry`. Filter by `channel` to separate UI
  from CLI starts.

## Data flow

```
                        (desktop) index.ts appBoot           (CLI) recordSiteRuntimeUsage funnel
                                 │                                        │
   renderer (apps/studio /       │ studio_app_launch                      │ studio_site_start
   apps/ui via Connector) ─IPC─▶ apps/studio/src/lib/tracks.ts   apps/cli/lib/tracks.ts
                                 │  (opt-out check)                       │  (opt-out + __ENABLE_CLI_TELEMETRY__)
                                 └──────────────┬─────────────────────────┘
                                                ▼
                          packages/common/lib/record-tracks-event.ts
                                (build pixel URL, no-op in dev/test/CI/E2E)
                                                ▼
                              GET https://pixel.wp.com/t.gif?...
```

### Which surface emits what

- **`studio_app_launch`** fires once per launch from the desktop Main process (`apps/studio/src/index.ts`
  `appBoot`), in parallel with the MC Stats launch bumps, and once per `studio ui` server start
  (`apps/cli/commands/ui.ts`). Only the desktop sends `is_first_launch`: the marker it derives that from
  (whether any stat was ever bumped) and the install id are shared with the CLI, so neither can tell a
  first browser launch from a first desktop one.
- **`studio_site_start`** is emitted **only** by the CLI, from the `recordSiteRuntimeUsage()` funnel in
  `apps/cli/lib/wordpress-server-manager.ts` — the single point every site start passes through. Every
  desktop site start delegates to the app-spawned CLI, so the CLI is the sole emitter and a start is
  counted exactly once whether it originated in a UI or standalone. The desktop passes its origin to the
  spawned CLI via the `STUDIO_TRACKS_ORIGIN` env var (`studio-ui:v2`), injected in
  `apps/studio/src/modules/cli/lib/execute-command.ts`.
- **`studio_site_created`** is likewise emitted **only** by the CLI, from the `site create` command
  (`apps/cli/commands/site/create.ts`) on successful creation. Every path a site comes into existence
  routes through it — new/blueprint (`createSite`), import and sync-pull (a blank site created via
  `createSite`, then populated), and duplicate (`copySite` copies the files, then also creates via the
  CLI). The CLI infers `flow_type=blueprint` from the blueprint arg; the callers thread the other
  non-`new` values down as a `--flow-type` hint (built into the CLI args by `buildSiteCreateArgs` in
  `packages/common/sites/create.ts`). The CLI also infers `flow_type=static_site_import` from a
  `--from <source>` arg — the source import becomes a blueprint internally, so that inference wins
  over any `--flow-type` hint — and records the kind of source as `source`: `url` (captured live by
  Data Liberation), `capture` (a local Data Liberation capture root), or `directory` (any other local
  static source). The URL or path itself is never sent. `channel`/`ui_version` resolve from
  `STUDIO_TRACKS_ORIGIN` exactly as for `studio_site_start`.
- **`studio_preview_site_create`/`_update`/`_delete`/`_delete_all`** are emitted **only** by the CLI,
  from the `preview` commands (`apps/cli/commands/preview/{create,update,delete}.ts`). Every desktop
  Previews-tab action (create/update/delete/delete-all) delegates to the app-spawned CLI (via the
  `SnapshotManager` fork in `packages/common/sites/snapshots.ts` and the direct `preview delete --all`
  fork), so the CLI is the sole emitter and each action is counted once whether it originated in a UI or
  standalone — `channel`/`ui_version` resolve from `STUDIO_TRACKS_ORIGIN` exactly as for
  `studio_site_start`. When an agent's `preview_create`/`preview_update`/`preview_delete` tool runs the
  command (Studio Code, or an agent app through `studio mcp`), its events also carry the session's
  `ai_session_id`, `agent_name` and `client`, the same identity as the design events below
  (`withTracksProps` in `apps/cli/lib/tracks.ts`); a command run any other way has none. The
  **`studio_preview_site_open`** event is the exception: the app records it when the owner opens or
  copies a preview's link (see below).
- **`studio_site_imported`/`studio_site_exported`** are emitted **only** by the CLI, from the `import`
  and `export` commands (`apps/cli/commands/import.ts`, `apps/cli/commands/export.ts`). The desktop
  Import/Export tab, the agentic UI's import and export buttons, and standalone-CLI runs all funnel there —
  `channel`/`ui_version` resolve from `STUDIO_TRACKS_ORIGIN` exactly as for `studio_site_start`. The
  events deliberately mean **a user imported/exported a backup**: paths that reuse the same CLI
  commands as an implementation detail — add-site-flow imports (Classic add-site, agentic onboarding
  import in both the desktop app and the browser UI) and sync-pull imports — pass a hidden
  `--suppress-tracks-event` flag and emit nothing. Runs in parallel with the MC Stats import/export
  counters for now.
- **`studio_checkpoint_*`** are emitted **only** by the CLI, from the checkpoint store
  (`apps/cli/lib/checkpoints.ts`), which every save, restore and deletion goes through: the
  `checkpoint` commands the apps run, and the automatic checkpoints Studio Code, `pull` and `import`
  save.
- **`studio_domain_*`** are emitted **only** by the CLI, from the `domain` commands
  (`apps/cli/commands/domain/`), which the terminal, Studio Code and `studio mcp` all run. When an
  agent adds a domain, `studio_domain_checkout` carries the session's `ai_session_id`, `agent_name`
  and `client`, as the preview events do.
- **`studio_sync_*`** are the deliberate exception to the CLI-is-the-sole-emitter pattern. Sync has
  **two independent implementations** — Classic's Redux thunks and pollers and the CLI `push`/`pull` commands —
  sharing only the connected-sites storage and the WordPress.com endpoints. Classic never invokes the
  CLI for either operation, so there is no funnel to emit from; each surface emits its own event and
  `channel`/`ui_version` identify it. The agentic UI runs the CLI commands for both operations
  (`pushSite`/`pullSite` in `packages/common/sites/sync.ts`) and lets the CLI emit, so the event
  carries the CLI's precise `failure_reason`; the host's `STUDIO_TRACKS_ORIGIN` attributes it to
  `studio-ui:v2` (desktop) or `studio-browser:v2` (`studio ui`). **Cancels emit nothing**
  at all, so `success=false` always means a real failure.
- **`studio_code_message_sent`/`studio_code_turn_completed`** are emitted **only** by the CLI, from
  `runAgentTurn` (`apps/cli/commands/ai/index.ts`). Every chat surface forks the CLI to run a turn —
  both desktop renderers via `packages/agent/node/run-manager.ts`, the `studio ui` server via the same
  module, and a standalone `studio code` directly — and that function is the one place holding the
  provider, model, resolved session id and turn outcome together. The desktop passes its origin to
  the fork via `STUDIO_TRACKS_ORIGIN` (the run-manager's injected `getTracksOrigin`, resolved per run
  because the user can switch renderer mid-session), exactly as for `studio_site_start`. `studio ui`
  supplies no origin — see below.
- **`studio_code_session_created`** is the exception to the above: sessions are created _in-process_
  via `createOrReuseAiSession` rather than by forking the CLI, so it fires from desktop Main
  (`createAiSession`). `createOrReuseAiSession` reuses an existing empty draft instead of piling up
  orphans, and returns a `created` flag so a reuse isn't counted as a creation.
- **`studio_code_design_option_proposed`/`studio_code_design_option_picked`** are emitted **only** by
  the CLI, from the two design tools every chat surface runs: `pick_design`
  (`packages/agent/core/tools/pick-design.ts`) is the single place catalog entries are drawn, so it records what
  was proposed; `present_design_options` (`packages/agent/core/tools/present-design-options.ts`) is the single
  place the user's answer lands, so it records the pick. Both take the `ai_session_id` from the running
  turn (`packages/agent/node/runtime/index.ts`); the MCP server gives each agent-app connection its own
  `ai_session_id`, with the app's MCP client name as `agent_name` and `client=studio-mcp`
  (`apps/cli/ai/runtimes/mcp/index.ts`). `channel`/`ui_version` resolve from `STUDIO_TRACKS_ORIGIN` exactly as for
  `studio_code_message_sent`. **Coverage caveat:** `present_design_options` only exists when a Studio UI
  is attached (rendered previews need a chat pane), so a terminal `studio code` session still records
  proposals but picks made through the generic `AskUserQuestion` tool are not distinguishable and are
  not recorded.
- **`studio_mcp_session_start`** fires from the MCP server (`apps/cli/ai/runtimes/mcp/index.ts`) once
  an agent app (Codex, Claude Code, …) has connected to `studio mcp`. `studio mcp` sets
  `STUDIO_TRACKS_ORIGIN=studio-mcp` for itself, so every event from its process and the processes it
  starts (the site, preview, sync and design events the agent triggers) carries `channel=studio-mcp`
  instead of counting as terminal use, plus `mcp_client` and, when the Studio plugin started the server,
  `plugin` and `plugin_version`: the plugin's MCP config sets `STUDIO_PLUGIN_ID` and its launcher sets
  `STUDIO_PLUGIN_VERSION`, while a hand-configured `studio mcp` has neither.
- **`studio_onboarding_complete`** fires from desktop Main (`saveOnboarding`), the single funnel both
  front-ends reach — Studio Classic when the user skips or logs in, the agentic UI when the welcome tour
  ends (`connector.setOnboardingCompleted`). It is emitted only on a genuine `false → true` transition, so
  a re-save can't look like a second user finishing. Its `authenticated` prop is resolved in Main from the
  stored token, which is what makes it the funnel's denominator (see the caveat below).
- **Account funnel.** `studio_account_prompt_viewed` counts visible presentations, not mounted hidden
  dialogs. `placement` distinguishes current prompts while `source` retains the historical vocabulary.
  `intent` describes the task and `journey_id` is an opaque, session-local join key.
- **`studio_wpcom_auth_started`** records an explicit enabled auth action before its browser handoff,
  including `auth_flow` (`signup`/`login`) and `auth_attempt_id`. Desktop and browser outcomes use a
  shared attempt store and props builder in `packages/common/lib/auth-tracks.ts`. OAuth `state` carries
  the attempt ID; parallel tabs are matched by ID, not the last initiation. Context expires after 15
  minutes and is lost on host restart. Missing context remains `source=unknown`.
- **`studio_wpcom_auth`** fires after token storage or for a callback/token-validation failure, from
  Desktop, browser, and CLI. `account_type=new` records signup intent, not confirmed account creation;
  it is absent for the combined Publish connection action and on CLI events.
  `studio_wpcom_auth_cancelled` records only observed popup/paste/input cancellation.
  `studio_wpcom_auth_launch_failed` records failed browser handoffs. Closing Studio or never returning
  produces no synthetic failure. CLI authentication already present is not a start.
- **Funnel denominators.** Use starts for auth conversion, prompt views for start rate, and first
  welcome exposure for onboarding completion. `studio_onboarding_complete.authenticated` measures
  authentication among completers only. A completion without an auth outcome does not prove the user
  never tried; they may have abandoned auth. Infer “no observed outcome within 24h” only for mature
  starts and keep explicit cancellation and telemetry loss distinct.
- **Task conversion.** `studio_account_journey_completed` records the first confirmed UI task result
  for a captured journey: successful preview, push, connect-and-pull, or AI turn (annotation requires
  a turn carrying annotations). It is a conversion marker, not another operation counter. Existing
  operation events stay at their owning emitters. Site-scoped journeys cannot complete on another
  site; a general Settings setup can complete on its first eligible task. Journeys are in memory,
  expire after 24h, and are invalidated on observed logout/account switch. They do not survive reload
  or prove satisfaction. Onboarding uses its completion event; account/usage intents end at auth.
- **`studio ui`** (the browser UI served by `apps/local`) sets `STUDIO_TRACKS_ORIGIN=studio-browser:v2`
  on its own process, so everything it forks — site operations and agent runs alike — inherits it and
  lands in `channel=studio-browser` rather than being mistaken for standalone-CLI usage. Earlier
  builds reported `studio-web`. The server has no
  Tracks wrapper of its own: `studio ui` injects the CLI's `recordTracksEvent` as the
  `recordTracksEvent` option of `startLocalServer`, which is what the events it records in-process
  (settings changes, session creation) and the ones the browser posts to it go through. The server
  keeps the user agent of the last browser that called it in `STUDIO_BROWSER_USER_AGENT`, for its
  events and those of the processes it forks: `platform` stays the computer's, and the browser is
  `browser_name` and `browser_version`. `studio_app_launch` is recorded before any browser connects,
  so it has neither.
- **WordPress Studio Cloud** (the `live` target of `apps/ui`, with `apps/live` as its backend in the browser)
  has no Studio process to send for it, so it sends the pixel itself, through
  `recordLiveTracksEvent` (`apps/live/src/tracks.ts`), with `channel=studio-cloud` and
  `ui_version=v2`. It records only a signed-in user's events, as `_ut=wpcom:user_id`: signing in to
  WordPress.com is how WordPress Studio Cloud is used, and its Settings say the statistics are linked to the
  account. Nothing is recorded for a visitor who isn't signed in, so no event is anonymous and the
  join ids are sent as they are. The opt-out is `analyticsOptOut` in the `preferences` setting
  the service keeps for all the user's browsers. The page records the `apps/ui` events
  (`connector.trackEvent`), `studio_app_launch` on each load, `studio_wpcom_auth` once per sign-in
  (from whichever tab sees it first, with `source=unknown`), `studio_site_created` (`flow_type`
  `new` or `blueprint`, `time_ms`) and `studio_setting_telemetry_change`. The agent's worker
  records `studio_code_session_created`, `studio_code_message_sent` and
  `studio_code_turn_completed` (`apps/live/src/agent/runs.ts`) and the design events, through the
  host's `tracks.record`. Its turn event carries `outcome` and `duration_ms` but not the CLI's turn
  stats. `platform` is the browser, the same as `browser_name`; `arch` is not sent.
  `app_version` is WordPress Studio's version at the trunk commit deployed, so many deployments
  share one.
- **Renderer-originated events** go through the `recordAnalyticsEvent` IPC handler
  (`apps/studio/src/ipc-handlers.ts`). Both renderers share the same Main single entry point, and the
  desktop wrapper's `commonProps()` attaches `channel`/`ui_version` centrally, so callers pass only
  event-specific props. The agentic `apps/ui` renderer routes through its `Connector.trackEvent`: the IPC connector
  reaches Main directly, while the `local` connector posts to `POST /api/analytics/event`, the
  browser's equivalent choke point. That route drops unknown event names and strips client-supplied
  `channel`/`ui_version`, so the server stays the only thing that labels an event's origin.

## Property vocabulary

Studio adopts the data team's standardized shared property names so events aggregate cleanly across
other products. Prefer a standard name over a bespoke one; only introduce a custom property when
none fits, and flag it for registration.

| Property                   | Meaning                                                               | Studio values                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channel`                  | Entry platform / application                                          | `studio-ui` (Electron app), `studio-browser` (browser UI served by `studio ui`), `studio-cli` (bare terminal invocation), `studio-mcp` (an agent app running `studio mcp`), `studio-cloud` (WordPress Studio Cloud)                                                                                                                                                                                                                                                    |
| `is_a11n`                  | Automattician flag (shared across products)                           | `true` / `false` (derived from the auth token email domain)                                                                                                                                                                                                                                                                                                                                                                                                            |
| `is_test`                  | Dev or test environment (shared across products)                      | `true` / `false`, never omitted. Set by the environment, never by the person: `true` for a CLI dev build a developer forced to send (`STUDIO_FORCE_CLI_TELEMETRY`), a throwaway config (`DEV_CONFIG_DIR`), the agent evals, and development, test, CI and E2E runs (`isTestEnvironment` in `analytics-environment.ts`)                                                                                                                                                 |
| `platform`                 | OS                                                                    | `darwin`, `win32`, `linux`; on `channel=studio-cloud`, the browser, as in `browser_name`, or `other`                                                                                                                                                                                                                                                                                                                                                                   |
| `browser_name`             | **Custom (Studio-only):** the browser Studio is used in               | `chrome`, `safari`, `firefox`, `edge`, `opera` or `samsung`, on `channel=studio-browser` and `channel=studio-cloud`; absent for any other browser. Chromium browsers that don't name themselves, such as Brave, count as `chrome`                                                                                                                                                                                                                                      |
| `browser_version`          | **Custom (Studio-only):** that browser's version                      | `143.0`, `26.2`, …                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `arch`                     | CPU architecture                                                      | `arm64`, `x64`, …                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `app_version`              | Product version                                                       | e.g. `1.15.0`. Exclude `1.0.0` from queries: no release has it, so those events came from the desktop boot unit test (`apps/studio/src/tests/index.test.ts`), which mocks `app.getVersion()` to `1.0.0` and sends a first launch from a fresh install on every boot. Until November 2026 the senders stopped it only on `CI` or `NODE_ENV=test`, and Vitest sets `NODE_ENV` only when it is unset; they now also refuse any Vitest run and any unpackaged desktop app. |
| `ui_version`               | **Custom (Studio-only):** which renderer chrome is running            | `v1` (Classic, until October 2026), `v2` (agentic). Orthogonal to `channel`: it does **not** encode Electron-vs-browser, so the browser UI is `studio-browser` + `v2` — it serves the same `apps/ui` bundle the desktop reports as `v2`. Absent for `studio-cli` and `studio-mcp`. No standard slot — must be registered as a Studio-custom property.                                                                                                                  |
| `mcp_client`               | **Custom (Studio-only):** the agent app, on `channel=studio-mcp`      | The MCP client name from the handshake: `codex-mcp-client` (Codex, in the ChatGPT app or terminal), `claude-code`, …                                                                                                                                                                                                                                                                                                                                                   |
| `plugin`, `plugin_version` | **Custom (Studio-only):** the Studio plugin that started `studio mcp` | `wp-studio@studio` and the plugin's version; absent when `studio mcp` was configured by hand, which is how plugin and hand-configured use are told apart                                                                                                                                                                                                                                                                                                               |

Common props (`platform`, `arch`, `app_version`, `is_a11n`, `is_test`, and `channel`/`ui_version`) are attached by the
wrappers — pass only event-specific props. A caller can't override `is_test`. On the desktop the wrapper's `commonProps()` attaches
`channel: studio-ui` and `ui_version: v2`; the
CLI wrapper resolves `channel`/`ui_version` from `STUDIO_TRACKS_ORIGIN`, and on `studio-mcp` adds
`mcp_client`, `plugin` and `plugin_version` from `STUDIO_MCP_CLIENT`, `STUDIO_PLUGIN_ID` and
`STUDIO_PLUGIN_VERSION`.

`surface` (in-app area, e.g. `onboarding`/`settings`) is live on `studio_setting_telemetry_change`; the renderer
supplies it per change (Main can't infer it) and it is meant to generalize to other settings-change
events. Reserved for later phases (documented so future events conform): `outcome` (`success`/`error`).

`source` plays the same role for `studio_wpcom_auth` — which login affordance the attempt started from —
with a wider value set than `surface`, since logins are offered from far more places than settings
changes. Like `surface`, the renderer supplies it (Main can't infer it) and it is threaded from the
initiating call. `account_type` (`new`/`existing`) and `authenticated` (boolean) are Studio-custom props
introduced with those events; register them alongside the events.

`sync_type` (the provider, such as `wpcom` or `spacefast`, or `pressable`/`unknown`) and `num_of_sites` (an integer count of the live sites
connected to one local site) are Studio-custom props introduced with the sync events; register them
alongside those events. `success`, `time_ms`, and `failure_reason` follow the conventions already
established by the import/export and preview-site events — a coarse, low-cardinality bucket enum for
the reason, never the raw error.

**AI / assistant events.** Studio Code assistant events use the data team's AI-event vocabulary so
they aggregate with other Automattic AI products. The shared identity props are built once by
`getAiTracksIdentity()` (`packages/common/lib/tracks-identity.ts`) — it lives in `common` because the
events are emitted from two places (the CLI for chat, Main for session creation) and the values must
not drift.

| Property        | Meaning                                                                                                                | Studio values                                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai_session_id` | The chat session                                                                                                       | The session's `crypto.randomUUID()`. Always the **resolved** id — the IPC/HTTP boundary also accepts an id prefix or `latest`.                                   |
| `turn_id`       | One dispatched AI turn, shared by its start and completion                                                             | Opaque UUID; distinct from the chat session ID                                                                                                                   |
| `agent_name`    | Agent runtime                                                                                                          | `pi`; for `studio mcp`, the agent app's MCP client name (`codex-mcp-client`, …)                                                                                  |
| `client`        | AI product                                                                                                             | `studio-code`, or `studio-mcp` for an agent app using Studio through `studio mcp` — `channel` still records the surface                                          |
| `ability_name`  | Predefined skill invoked                                                                                               | `annotate`/`taxonomist`/`need-for-speed`/`rank-me-up`/`liberate`/`feedback`; absent for an ordinary message                                                      |
| `outcome`       | How a turn ended                                                                                                       | `success`/`error`/`interrupted`/`max_turns` (mirrors the session log's `TurnStatus`)                                                                             |
| `catalog`       | **Custom (Studio-only):** which design catalog a design event is about                                                 | `directions` (artistic direction, the look), `layouts` (signature concept, the page structure), `variation` (other variations the user asked to see; picks only) |
| `draw_id`       | **Custom (Studio-only):** groups the `option_proposed` rows of one `pick_design` call back into the set shown together | A random UUID per call                                                                                                                                           |
| `answer_type`   | **Custom (Studio-only):** how the user answered a design question                                                      | `picked`, `other_options` (asked for a fresh draw), `free_form` (typed their own answer — the text is **never** sent), `none`                                    |

**Provider props.** `provider`, `target_provider` and `previous_provider` are provider ids from
`@studio/providers` (`wpcom`, `anthropic`, `openai`, `gemini`, `github-copilot`, `meta`, `xai`,
`spacefast`), and `connection_method` the id of the method the account connects with. They are
**Custom (Studio-only)** props, built once in `packages/common/lib/ai-provider-tracks.ts` so the
CLI, Desktop Main and `studio ui` send the same values; register them with the events. Only the
method id is read from the account: never its key or token, email, login or account id.

`agent_version` is not sent: pi is pinned per Studio release, so `app_version` already determines it.
`is_test` is a common prop on every event. Most test runs are still suppressed at the source, so it is
`false` on nearly every event that reaches Tracks; it marks the ones that get through, such as a
developer forcing a dev build to send.

**Privacy.** These events never carry prompts, replies, raw error text (`errorMessage` can embed
filesystem paths and site names), site names or paths, or the instructions content. Nor do they
name a model a server the user runs lists, or that server's address: the chat events report such a
model as `local-model`. `ability_name` is
resolved against the skill catalog by `resolveSkillFromPrompt`, so arbitrary slash text a user typed
can never reach an event prop.

## Event catalog

Every event also carries the common props `channel`, `ui_version`, `is_a11n`, `is_test`, `platform`, `arch`,
`app_version` (attached by the wrappers; `ui_version` is absent for pure-CLI `channel=studio-cli`
events). The tables below list the event-specific props, grouped by kind.

#### Lifecycle events

App and site lifecycle. The two site events are emitted by the CLI (the sole emitter for each), so a
start / creation is counted once whether it originated in a UI or the standalone CLI — filter by
`channel` to separate them.

| Event                             | Emitted from                                       | Event-specific props                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_app_launch`               | Desktop Main (`appBoot`); `studio ui` server start | `is_first_launch` (desktop only), `defender_prompt_answer` (desktop on Windows only: the saved answer to the Defender prompt when the app launched, `yes`/`yes_app_only`/`no`/`none`; `yes_app_only` predates the prompt covering bundled PHP, and `yes` doesn't mean the exclusion was applied)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `studio_defender_prompt_answered` | Desktop Main, Windows only                         | `outcome` (`excluded`: accepted and applied; `permission_denied`: accepted, then the Windows permission dialog was cancelled; `failed`: accepted, but the command failed; `declined`), `entry_point` (`launch`/`help_menu`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `studio_mcp_session_start`        | CLI MCP server, once an agent app connects         | `mcp_apps` (boolean — whether the app renders MCP Apps, such as the design picker and the WordPress tab), plus the `studio-mcp` origin props `mcp_client`, `plugin`, `plugin_version`. One per connection: distinct identities on it (install IDs, or accounts once linked), split by `plugin`, count the people using Studio from agent apps.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `studio_site_start`               | CLI site-start funnel                              | `command` (the command that started the site: `start`/`create`/`import`/`pull`/`config`/`restore`), `success` (boolean), `time_ms` (start duration), `file_access` (the site's PHP file-access mode: `site-directory`/`all-files`). On success also `running_site_count` (running Studio sites after this one comes up). On failure instead `failure_reason` (coarse, low-cardinality: `timeout`/`port_unavailable`/`php_error`/`process_exited`/`unknown` — the raw error is never sent). Both also carry the milliseconds of each step that finished: `daemon_ms`, `wp_config_ms`, `wordpress_install_ms`, `blueprint_ms`, `symlink_scan_ms`, `php_first_worker_ms` (until the first PHP worker answered), `php_workers_ms` (until all workers answered), `proxy_ready_ms`, `admin_credentials_ms`; on a failure, the first missing step is the one that did not finish. `time_ms` is the whole start: for a `site start` an app requested, it counts from the request, so it includes the app spawning and loading the CLI and the CLI's checks before the steps above (in versions after 2.1.0; through 2.1.0 it counted from the server start, the first step). |
| `studio_site_created`             | CLI site-create funnel                             | `site_id` (opaque local site UUID when its record is resolved; reused by preview create/update), `flow_type` (`new`/`blueprint`/`import`/`sync`/`duplicate`/`ai`/`static_site_import`), `source` (`url`/`capture`/`directory` — the kind of `--from` source, only present when `flow_type` is `static_site_import`; the URL/path itself is **never** sent), `php_version`, `wp_version` (resolved from disk; `-` if unknown), `custom_domain` (boolean — the domain string is **never** sent), `ssl_enabled` (boolean), `time_ms` (creation duration, including any dependency update first), `used_spare_wordpress` (boolean, Windows only — whether the site got the copy of WordPress prepared in the background instead of its own). Emitted once per **successful** creation.                                                                                                                                                                                                                                                                                                                                                                                   |
| `studio_site_create_failed`       | CLI site-create funnel                             | Emitted once per **failed** `site create` (a cancelled prompt emits nothing). `flow_type` and `source` as on `studio_site_created`, `time_ms` (duration up to the failure). `failure_reason` is coarse and low-cardinality: `capture` (Data Liberation could not capture the `--from` URL), `ssi_import` (Static Site Importer failed), `disk_full`, or the step an untagged error failed in: `prepare` (before the site exists — validation, Static Site Importer download, Blueprint loading) or `create` (WordPress setup, server start, Blueprint). The raw error is **never** sent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `studio_remote_site_added`        | `apps/ui` (`useOpenHostedSite`), every app         | `provider` (the sites provider: `wpcom`, `ssh`, `spacefast`). An existing site of a hosting account added to the sidebar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

#### Add-site Blueprint dialog events

The shared agentic add-site dialog emits these through `Connector.trackEvent` in Desktop
(`channel=studio-ui`, `ui_version=v2`) and `studio ui` (`channel=studio-browser`, `ui_version=v2`).
Each event records one visible user action. Rendering cards/screenshots and Back navigation emit none
of these Blueprint events.

| Event                                      | User action                                                              | Event-specific props                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `studio_blueprint_viewed`                  | Gallery card opens details                                               | `blueprint_slug`, optional `use_case`                                                     |
| `studio_blueprint_use_case_filter_changed` | Select a different category or explicitly clear filters                  | `use_case`, including `all` for Clear filters or selecting Create from a filtered gallery |
| `studio_blueprint_preview_in_browser`      | Click Preview in browser in details, before opening the external URL     | `blueprint_slug`, optional `use_case`, `placement=add_site_blueprint_details`             |
| `studio_blueprint_create_site_intent`      | Click Create site in details, before preparing creation or opening setup | `blueprint_slug`, optional `use_case`, `placement=add_site_blueprint_details`             |
| `studio_blank_site_selected`               | Click the Blank site gallery card                                        | `placement=add_site_blueprint_gallery`                                                    |

`blueprint_slug` is only the public catalog slug returned for a gallery entry, never an uploaded
Blueprint's name or file path. `use_case` is the active filter (`business`, `blog`, `portfolio`, `store`,
`events`, or `development`); view, preview, and create events omit it when unfiltered rather than
inferring a category from the Blueprint. Re-selecting the active category emits nothing. Back can
restore a previous filter without emitting a filter-change event.

Create intent includes setup fallbacks and attempts that later fail; an explicit retry records another
intent. Successful creation remains the existing CLI-owned `studio_site_created` with
`flow_type=blueprint`. These events add no person, session, site, or correlation identifiers. They use
the existing anonymous install identity and opt-out/build gates. No preview URLs, screenshot URLs,
titles, paths, emails, credentials, or raw errors are sent. Tracking failures do not block the action.

Register all five event names and their listed props, plus the wrapper-attached `channel`,
`ui_version`, `is_a11n`, `platform`, `arch`, and `app_version` props. `blueprint_slug` and `use_case`
are custom properties; `placement` adds the two fixed values above for these events.

#### Add-site dialog and no-sites events

The same renderer `Connector.trackEvent` path records Add site dialog and empty-workspace events.
`flow_type` reuses the `studio_site_created` values. Blueprint path views stay on
`studio_blueprint_viewed`; Blank picks stay on `studio_blank_site_selected`. View events fire once
per presentation, not on re-render. Tab views fire when that tab becomes visible. Closing the dialog
after a successful create emits no close event, even if starting the chat failed. Changing sections
or covering the dialog with Settings keeps the same visit and its original entry point. Browser Back
can end a visit. Moving directly from New to Blank setup counts as one `new` view. Accepting an
uploaded Blueprint counts as an Import selection. Choosing a local or live destination counts as
an Existing site selection.

| Event                            | When                                                                 | Event-specific props                                                                                                                                     |
| -------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_add_site_dialog_opened`  | Add site dialog becomes visible                                      | `entry_point` (`welcome`/`auto_open`/`start_here`/`sidebar`/`other`)                                                                                     |
| `studio_add_site_dialog_closed`  | Dialog closes without creating a site                                | `entry_point`, `flow_type` (`new`/`blueprint`/`import`/`sync`/`ai`/`static_site_import`) for the tab or start path showing at close                      |
| `studio_add_site_path_viewed`    | A start path or tab becomes visible                                  | `flow_type` (`new` for the New gallery or Blank setup, `import` for the Import tab, `sync` for Existing site, `ai` when the Instructions field is shown) |
| `studio_add_site_path_selected`  | Import, static import, Existing site, or AI prompt is picked         | `flow_type` (`import`/`static_site_import`/`sync`/`ai`)                                                                                                  |
| `studio_no_sites_viewed`         | No-sites Start here screen (or its load-error state) becomes visible | `screen` (`start_here`/`error`)                                                                                                                          |
| `studio_no_sites_action_clicked` | Start here or Try again is clicked                                   | `action` (`start_here`/`try_again`)                                                                                                                      |

Event-specific properties contain only the fixed values above. They exclude site names, URLs,
file paths and prompt text. The shared Tracks sender sets `_ui` to the random install ID for
anonymous events or the WordPress.com user ID for linked events.

#### Site operation events

Day-to-day site actions. **Stop and delete are emitted by the CLI** (the sole funnel — the desktop
delegates both to the CLI, so standalone-CLI usage is counted too; filter by `channel`). The **open**
actions are emitted from the renderer (both Classic and agentic). `open_in_terminal` is the exception:
it fires from Desktop Main (`openTerminalAtPath`) — a single funnel that also covers the agentic UI,
whose connector routes through it. `open_in_editor` is _not_ emitted in Main's `openAppAtPath`, because
that handler is shared with single-file opens (AI skills, "Open <file>"); it fires at the three "open
site in editor" affordances instead (Classic overview button + site-menu, and the agentic UI's
`openSiteInEditor` connector method).

The site-content open events carry a **`browser`** prop recording where the content opened:
`external` (the OS browser) or `internal` (the in-app preview panel). The current UI emits `internal`
for explicit project-tool opens (including their shortcuts and new-tab menu), chat tool links, and
selection of a different preview tab. Front end maps to `open_in_browser`, WP Admin to
`open_wp_admin`, database to `open_phpmyadmin`, design system to `open_design_system`, and Email log
to `open_email`. Opening another tab counts even when it shows the same realm; re-selecting the
active tab emits nothing. Initial rendering, restored tabs, and programmatic navigation do not
emit an open event. Free-form address-bar navigation is outside these events.

External browser/Admin/phpMyAdmin destinations emit their matching event with `browser: external`.
The preview's external-open button and tab context menu also emit the event matching the content
being opened, for both local and live previews. Design system and Email log exist only in Studio's
preview, so their events always carry `browser: internal`. Design system cannot open externally; the
Email log's file-manager action opens its local folder and does not emit a content-open event.

`studio_panel_opened` is separate from workspace layouts and preview content. In the current UI,
site selection emits `panel: assistant`, and site-settings actions emit `panel: settings`. Older
Classic releases emitted tab-strip values (`overview`, `sync`, `settings`, `assistant`,
`import-export`, `previews`); earlier agentic releases also emitted overview/debugging route changes.
These historical values remain valid for older releases. No site names, paths, or URLs are sent.

| Event                             | Emitted from                                                     | Event-specific props                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_site_stop`                | CLI site-stop funnel                                             | `running_site_count` (running Studio sites remaining after this stop). A "stop all" emits one event per stopped site, counting down to 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `studio_site_delete`              | CLI site-delete funnel                                           | `delete_files` (boolean — whether the site's files were moved to trash). Emitted once per **successful** delete.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `studio_site_open_in_browser`     | Renderer (Classic + agentic)                                     | `browser` (`external`/`internal`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `studio_site_open_in_editor`      | Renderer (Classic + agentic)                                     | `editor` (the resolved editor, e.g. `vscode`/`phpstorm`). Emitted at the "open site in editor" affordances, not in Main's `openAppAtPath` — that handler is shared with single-file opens (AI skills, "Open <file>"), which must not count as opening the site.                                                                                                                                                                                                                                                                                                                                                                                             |
| `studio_site_open_in_terminal`    | Desktop Main (`openTerminalAtPath`)                              | `terminal` (the resolved terminal, e.g. `terminal`/`iterm`/`ghostty`/`warp`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `studio_site_open_wp_admin`       | Renderer (Classic + agentic)                                     | `browser` (`external`/`internal`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `studio_site_open_phpmyadmin`     | Renderer (Classic + agentic)                                     | `browser` (`external`/`internal`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `studio_site_open_design_system`  | Renderer (agentic)                                               | `browser` (always `internal` — the design system view only exists in the preview panel)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `studio_site_open_email`          | Renderer (agentic)                                               | `browser` (always `internal` — the email view only exists in the preview panel)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `studio_site_open_folder`         | Renderer (Classic + agentic)                                     | (none — opens the OS file manager)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `studio_panel_opened`             | Renderer (site selection/settings; historical Classic tabs)      | `panel` — current UI: `assistant` for site selection, `settings` for site-settings actions. Historical releases also used `overview`/`debugging` and Classic-only `sync`/`import-export`/`previews`.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `studio_workspace_layout_changed` | Renderer (shared workspace layout setters, Desktop + browser UI) | `layout` (`chat` = chat only, `split` = chat and panel, `panel` = panel only); opaque `site_id` when the local site resolves. Emitted once per user-driven change to the resulting visible layout from header controls, View menu, command palette, shortcuts, chat show/hide actions, explicit tool opens that reveal the panel, or closing the final preview tab. Navigation to a different site is not a layout choice. Re-selecting the current layout, initial rendering, site lifecycle changes, viewport-forced changes, and annotation-forced changes emit nothing. Existing Tracks opt-out and build-disable gates apply; delivery is best-effort. |

#### Responsive preview controls

| Event                               | Emitted from                                        | Event-specific props                                                                                                                                                                                 |
| ----------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_responsive_preview_changed` | Renderer responsive controls (Desktop + browser UI) | `action` (`preset_change`/`manual_resize`), `preset_category` (`phone`/`tablet`/`desktop`/`custom`), `width_bucket` and `height_bucket` (each `under_600`/`600_to_1023`/`1024_to_1439`/`1440_plus`). |

Emits once per explicit preset change or completed manual resize on a site preview (front end or
WP Admin, local or live). Named device presets carry a fixed category: phones, including the open
foldable preset, are `phone`; iPads are `tablet`; Desktop is `desktop`. The Responsive option and
manual dimension edits/handles are `custom`. Rotation retains the named preset's category.

Pointer resizing emits on pointer release, never on drag movement. Valid dimension inputs commit on
Enter/blur; keyboard handle repeats commit once on key release or blur. Rotation is a manual resize.
Reselecting the current preset, unchanged dimensions (including square rotation), net-zero/clamped
gestures, and duplicate completion notifications emit nothing. Cancelled/interrupted gestures are
discarded, including capture loss, site changes, hiding/disabling the preview, and unmounting.
Distinct completed interactions remain separate events even when their size buckets match.

Initial rendering, restored settings, programmatic updates, automatic viewport resizing, Fit/zoom,
and showing/hiding the device toolbar do not emit this event. Existing content-open events also
exclude initial/restored/programmatic displays, so they describe explicit opens rather than every
preview display. Responsive interactions can occur on a restored preview without an open event.
Multiple size buckets intentionally cannot distinguish actual sizes within the same bucket pair.

The existing anonymous installation identity, opt-out, and build/environment gates apply. Only the
four bounded properties above and existing wrapper-provided common properties are sent: no device
names, raw dimensions, content, URLs, paths, site identifiers, or person identity. Recording is
best-effort; failures must not block the controls. An interaction does not establish that a
responsive issue was found or fixed. Local tests/logs do not verify production receipt.

#### Import/export events

Backup import/export, emitted by the **CLI** `import`/`export` commands (the sole funnel — the desktop
and agentic UI delegate to the CLI, so standalone-CLI usage is counted too; filter by `channel`). Both
events mean a **user-initiated** backup operation: add-site-flow imports and sync-pull imports
suppress the event via a hidden `--suppress-tracks-event` flag (see "Which surface
emits what"). No file names or paths are ever sent. `failure_reason` is coarse and low-cardinality:
the known failure points throw `LoggerError`s tagged with a machine-readable `code`, which the
classifier returns directly — the raw, `__()`-translated error message is never sent or matched on
(it can carry filesystem paths, and its text varies by locale).

| Event                  | Emitted from | Event-specific props                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_site_imported` | CLI `import` | `success` (boolean), `importer_type` (`jetpack`/`local`/`playground`/`sql`/`wpress`/`xml`, or `unknown` when the failure occurred before an importer started), `time_ms` (total command duration, incl. the server restart). On failure also `failure_reason` (`disk_full`/`file_not_found`/`no_backup_handler`/`no_importer_found`/`invalid_zip`/`extract`/`database_import`/`wxr_import`/`bundled_wp_missing`/`unknown`). |
| `studio_site_exported` | CLI `export` | `site_id` (opaque local site UUID when resolved), `success` (boolean), `export_type` (`full`/`content`/`db`/`blueprint` — the `--mode` flag; sync pushes are suppressed, so in practice `content` appears only from standalone `studio export --mode content` runs), `time_ms` (export duration). On failure also `failure_reason` (`disk_full`/`no_exporter_found`/`database_export`/`site_meta`/`unknown`).               |

#### Checkpoint events

Checkpoints save and restore a local site's files and database. Every surface acts on them through the
CLI, so each event is counted once; filter by `channel` to tell the apps from the CLI. A checkpoint
never carries its name or the prompt it was saved for. `checkpoint_kind` is what the checkpoint was
saved for: `manual` (saved by a person), `prompt` (before a Studio Code prompt), `pull`, `import`, or
`restore` (the "Before restore" checkpoint that undoes a restore).

| Event                        | Emitted from                   | Event-specific props                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_checkpoint_created`  | CLI checkpoint store (save)    | `site_id`, `checkpoint_kind` (`manual`/`prompt`/`pull`/`import`), `success` (boolean), `time_ms` (save duration, cleanup included). On success also `reused` (boolean: an automatic save on a site unchanged since its latest checkpoint, which then serves instead of a new one; always `false` for `manual`). The "Before restore" checkpoint is not counted here.             |
| `studio_checkpoint_restored` | CLI checkpoint store (restore) | `site_id`, `checkpoint_kind` of the checkpoint restored (`prompt` is mostly Restore to before this in a chat), `age_ms` (how old it was), `success` (boolean), `time_ms` (the rewrite of the site, without stopping and starting it; a restart shows as `studio_site_start` with `command=restore`). `checkpoint_kind` and `age_ms` are absent when the checkpoint wasn't found. |
| `studio_checkpoint_deleted`  | CLI checkpoint store (delete)  | `site_id`, `all` (boolean: every checkpoint of the site). For one checkpoint also `checkpoint_kind`. Sent only on success; the automatic cleanup by age and storage cap and the deletion of a site send nothing.                                                                                                                                                                 |

#### Preview site events

Preview-site sharing (WordPress.com hosted previews, "snapshots" in code). Create/update/delete/delete-all
are emitted by the **CLI** (the sole funnel — the desktop Previews tab delegates all four to the CLI, so
standalone-CLI usage is counted too; filter by `channel`). **Open** fires from the **renderer** when the
user clicks a preview's URL to visit it. No site names, paths, or URLs are ever sent. `failure_reason` is
coarse and low-cardinality (the raw error is never sent).

| Event                            | Emitted from                                             | Event-specific props                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_preview_site_create`     | CLI `preview create`                                     | `blog_id` (the preview's WordPress.com site, once it was built), `site_id` and `preview_id` (opaque local UUIDs when their records are resolved), `success` (boolean), `time_ms` (creation duration). On success also `site_preview_count` (the user's unexpired previews of this local site, this one included). On failure also `failure_reason` (`auth_required`/`size_limit`/`expired`/`not_found`/`timeout`/`upload`/`unknown`). |
| `studio_preview_site_update`     | CLI `preview update`                                     | `blog_id` (the preview's WordPress.com site; for a Jurassic Ninja preview, the site it moved to, so absent when it failed before moving), `site_id` and `preview_id` (opaque local UUIDs when their records are resolved), `success` (boolean), `time_ms` (update duration). On success also `site_preview_count` (as for create). On failure also `failure_reason` (same vocabulary as create).                                      |
| `studio_preview_site_delete`     | CLI `preview delete` (single)                            | `blog_id`, `site_id` and `preview_id` (as for update; absent when the preview wasn't found), `success` (boolean). On failure also `failure_reason` (`auth_required`/`not_found`/`validate`/`delete`/`unknown`, plus the create vocabulary for coded errors). Emitted once per single delete, successful or failed.                                                                                                                    |
| `studio_preview_site_delete_all` | CLI `preview delete --all`                               | `count` (number of the user's preview sites removed). Emitted once per **successful** delete-all (a single bulk server operation, not per site), so it carries no `blog_id`.                                                                                                                                                                                                                                                          |
| `studio_preview_site_open`       | Renderer (Share menu, Publish panel, Settings → Sharing) | `action` (`open` or `copy` the preview's link), `entry_point` (`share_menu`, `publish_panel` or `settings`), `blog_id` (WordPress.com previews only), `site_id` (local site). Classic's Previews list sent it with no properties.                                                                                                                                                                                                     |

`blog_id` is the preview's WordPress.com site ID, so Studio's events join the server's
`wpcom_preview_site_*` events. A Jurassic Ninja preview has no WordPress.com site, so it sends none.

`site_id` and `preview_id` are separate random UUIDs stored on local site and preview records.
`studio_site_created` reuses the same site `tracksId` as preview create/update, for desktop-initiated
and standalone CLI operations.
They are not derived from operational IDs, names, paths, URLs, usernames, or content. A site UUID
remains stable for its local record's lifetime; a preview UUID survives updates and reconciliation.
A failed preview create has no `preview_id` until a preview record exists. Export, Sync connect, and
Sync push reuse the same site `tracksId` as create/preview; they omit `preview_id`. Missing site UUIDs
are initialized lazily with `crypto.randomUUID()`, with no config-version migration. Unresolved IDs
and lookup/persistence failures omit `site_id` without failing the operation or suppressing its event.
The existing events and their success/failure meanings are unchanged; no confirmation semantics are added.
These props add no PII, person-level props, visitor tracking, or person identity joins. The anonymous
install UUID and existing Tracks privacy, opt-out, and build-disable checks are unchanged.

#### Sync events

Push/pull with WordPress.com and Pressable, plus the connection funnel. Unlike import/export and
preview sites, sync has **no single funnel**: three independent implementations (Classic's Redux
thunks and pollers, the agentic UI's mutation hooks, and the CLI `push`/`pull` commands) share only
the connected-sites storage and the WordPress.com endpoints. Each emits its own event — filter by
`channel`/`ui_version` to separate them. See "Which surface emits what" for the one overlap (pull)
and how it's deduplicated.

**Cancels emit nothing at all** — not `success=false`. Backing out of the site picker, declining the
size-limit warning, aborting a download, and Ctrl-C'ing the CLI all produce no row. So `success=false`
always means a genuine failure and the success rate is clean, but total sync _attempts_ undercount by
the cancel volume.

`studio_sync_create_site` and `studio_sync_publish_site` fire at the **handoff to WordPress.com
checkout, not at completion** — the user may abandon it. The completion signal arrives later as a
`studio_sync_connect` via the `wp-studio://` deep link, so the gap between them is the funnel; neither
checkout event is a success count. Which of the two fires is decided by the checkout parameters rather
than the button label: `section=studio-sync` is a create, `section=publish-site` + `autoOpenPush` is a
publish. That means the agentic UI's "Create a new WordPress.com site" button in the publish picker
reports as a **publish** (it uses the publish parameters), while its onboarding "Create a WordPress.com
site" button reports as a create. The Share panel adds `entry_point` to its checkout handoff.
It records `launch` for **Launch on WordPress.com**, `continue` for **Continue on WordPress.com**
(`publish` until December 2026), and `publish` for **Publish**. The previous domain offer used
`get_free_domain`. CLI `preview launch`, which the CLI and agents use to open a preview's checkout,
records the same event with `entry_point=preview_launch`. When checkout is for a preview's site, the
event carries the preview's `blog_id` (the WordPress.com site that is bought), so a plan purchase can
be traced back to the preview; checkout for a new site has none.

In-app WordPress.com hosting activation in the existing-site pickers records
`studio_sync_hosting_confirm_shown` when the confirmation opens and `studio_sync_hosting_started`
on confirmation. `studio_sync_hosting_completed` fires only when a fresh account list shows the site
is syncable. `studio_sync_hosting_failed` covers ineligibility, request or transfer failures, and
timeouts. All four events carry `blog_id` and `sync_type`.

No site names, URLs, paths, or raw error text are ever sent — `failure_reason` is a fixed bucket enum.

| Event                      | Emitted from                                                                                         | Event-specific props                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_sync_pull`         | Classic slice + CLI `pull` (standalone and agentic UI)                                               | `success` (boolean), `sync_type`, `time_ms` (full pull duration, incl. the remote backup and the local import). On failure also `failure_reason`. CLI pulls send `pull_engine`: `reprint`, `backup` (a WordPress.com site imported from its Jetpack Backup) or `archive` (an archive another provider sends, such as a site over SSH). The CLI's Reprint pull also sends `site_kind` (`preview` when the source is one of the user's preview sites, `site` otherwise, `unknown` when previews could not be listed). |
| `studio_sync_push`         | Classic slice + CLI `push` (standalone and agentic UI)                                               | `site_id` (opaque local site UUID when resolved), `success` (boolean), `sync_type`, `time_ms` (full push duration, incl. the local export, upload, and the remote import). On failure also `failure_reason`.                                                                                                                                                                                                                                                                                                        |
| `studio_sync_connect`      | Classic site-selection handler + agentic UI (publish picker, deep-link listener, onboarding connect) | `site_id` (opaque local site UUID when resolved), `success` (boolean), `num_of_sites` (live sites connected to this local site **after** this connect, so a first connection reports 1). On failure also `failure_reason`.                                                                                                                                                                                                                                                                                          |
| `studio_sync_disconnect`   | Classic sync tab + agentic UI disconnect dialog                                                      | (none)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `studio_sync_create_site`  | Classic Create-site button + agentic UI onboarding connect                                           | (none — opens WordPress.com checkout)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `studio_sync_publish_site` | Classic Publish-site button + agentic UI publish picker + CLI `preview launch`                       | `entry_point` (`publish`, `launch` or `continue` in Share; `preview_launch` from the CLI). The classic flow omits it. For a preview's checkout also `blog_id` (the preview's WordPress.com site); the CLI also sends `site_id` and `preview_id`, the app `site_id`.                                                                                                                                                                                                                                                 |

`sync_type` is the kind of live site the sync exchanged data with: the provider it is on (`wpcom`,
`spacefast`, and any provider added later), `pressable` for a WordPress.com site Pressable hosts, or
`unknown` (the connected site wasn't available at emit time — a deep-link connection whose site lookup missed
never learns the hosting kind, and reporting the placeholder's hardcoded value would invent data).

`blog_id` is the connected site's WordPress.com site ID. Push, pull, connect and disconnect send it
with `sync_type=wpcom` (a pulled preview included), so these events join WordPress.com's own events
for the site. A Pressable site, another provider's site, or an unknown one sends none.

`failure_reason` names the step that broke: `size_limit`, `sql_import`, `timeout`, `remote_backup`,
`remote_import`, `upload`, `network`, `payload_too_large`, `auth`, `not_found`, `local_import`,
`local_export`, `disk_full`, `storage_write`, `site_fetch`, `live_changed` (a push that would
have replaced the live database stopped because the live site changed since the last sync),
`unknown`. Classified by `classifySyncFailure` (`packages/common/lib/sync/classify-sync-failure.ts`), shared by all three
surfaces. It prefers an **untranslated** substring match (`ENOSPC`, `ECONNRESET`, …) — an
environment failure like a full disk is more actionable than whichever step it interrupted — then a
bucket the call site is certain of, the HTTP status, and finally the phase the sync was in. Only
untranslated system/library substrings are matched — `__()` display text is locale-dependent and
embeds site names and filesystem paths.

In the CLI those certain buckets come from the `LoggerError` codes the `sync-api` wrappers attach
(`apps/cli/lib/sync-api.ts`), so a remote-side failure is attributed to the step that actually broke
rather than inheriting the caller's fallback. `push` and `pull` also pass the step they were in
(`local_export`, `upload`, `remote_backup`, `remote_import`, `local_import`) as the phase, so
`unknown` is left only for failures before the sync starts.

#### Domain events

`studio_domain_checkout` fires when a domain is added to the WordPress.com cart and its checkout link
handed to the user, **not** when it is bought. The purchase is WordPress.com's
`wpcom_product_purchase`, which records the cart's `source` (`studio-cli`, `studio-code` or
`studio-mcp`) and, for an agent, the same `ai_session_id`, so the gap between the two is the funnel.
Domain names, search words, DNS values and nameservers are never sent. Each event fires once the
change or lookup succeeds; failures emit nothing.

| Event                    | Emitted from                                             | Event-specific props                                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_domain_search`   | CLI `domain search` and `domain check`                   | `action` (`search` for suggestions, `check` for named domains), `results` (domains returned), `available` (of those, how many can be registered, transferred or connected)                                                  |
| `studio_domain_checkout` | CLI `domain add`                                         | `kind` (`register`, `transfer` or `connect`), `on_its_own` (bought without a site's cart: no site named, or one WordPress.com doesn't host), `free` (the site's plan pays the first year)                                   |
| `studio_domain_change`   | CLI `domain primary`, `domain dns`, `domain nameservers` | `action` (`primary`, `dns` or `nameservers`). `dns` adds `added` and `removed` (record counts); `nameservers` adds `target` (`wpcom` for WordPress.com's, `host` for others). Reading records or nameservers emits nothing. |

#### Settings-change events

All fire **only on a real change** (the writer compares against the persisted value first), and all carry
a `surface` prop identifying where the change was made — `settings` unless noted. The user preferences
(telemetry through agentic features below) are written by `writeUserPreferences`
(`packages/common/lib/user-settings/user-preferences.ts`), which records them from Desktop Main and from
`studio ui` alike; the other events below still fire from Desktop Main only.
Sensitive values are never sent as strings (see `is_default` and the directory note below).

| Event                                     | Emitted from                                                                                   | Event-specific props                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_setting_telemetry_change`         | `writeUserPreferences`                                                                         | `status` (`on`/`off`), `surface` (`onboarding`/`settings`) — recorded while analytics is still ON (before the write when turning off, after it when turning on) so the opt-out gate never self-suppresses it.                                                                                                                                                                                                                                                                                                                         |
| `studio_setting_appearance_change`        | `writeUserPreferences`                                                                         | `mode` (`light`/`dark`/`system`), `surface` (`settings`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `studio_setting_language_change`          | `writeUserPreferences`                                                                         | `locale`, `surface` (`settings`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `studio_setting_code_editor_change`       | `writeUserPreferences`                                                                         | `editor`, `surface` (`settings`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `studio_setting_terminal_change`          | `writeUserPreferences`                                                                         | `terminal`, `surface` (`settings`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `studio_setting_default_directory_change` | `writeUserPreferences`                                                                         | `is_default` (boolean), `surface` (`settings`) — the directory path is **never** sent (it contains the user's home path).                                                                                                                                                                                                                                                                                                                                                                                                             |
| `studio_setting_quit_action_change`       | `writeUserPreferences`                                                                         | `behavior` (`stop`/`stop-and-auto-start`/`leave-running`), `surface` (`settings`)                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `studio_setting_cli_change`               | `installStudioCli`/`uninstallStudioCli`                                                        | `installed` (boolean), `surface` (`settings`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `studio_setting_agentic_features_change`  | No longer emitted: was the Studio Code on/off toggle in Settings → AI, removed in October 2026 | `enabled` (boolean), `surface` (`settings`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `studio_setting_ui_change`                | No longer emitted: was the Classic ↔ agentic UI switch, removed with Classic in October 2026  | `type` (`classic`/`agentic`), `surface` (`settings`/`banner`/`menu`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `studio_setting_instructions_change`      | `saveGlobalAgentInstructions`                                                                  | `has_content` (boolean), `length_bucket` (`empty`/`short` ≤200/`medium` ≤1000/`long`), `surface` (`settings`) — the instructions text is **never** sent. See the edit-session note below.                                                                                                                                                                                                                                                                                                                                             |
| `studio_setting_ai_provider_change`       | `changeAiSettings` (`packages/common/lib/ai-provider-tracks.ts`)                               | `action` (`connect`/`disconnect`/`select`), `target_provider` (the provider acted on, including `spacefast`), `connection_method` (see below), `success` (boolean), `failure_reason` (only when `success=false`), `provider` (the chat provider selected after the change), `previous_provider` (the one selected before), `surface` (`settings`; `terminal` from a CLI command; `chat` when a Studio Code run in an app fell back to another provider because the selected one stopped working). See the provider-change note below. |

**Reading `studio_setting_ai_provider_change`.** Every host runs connections, disconnections and
selections through `changeAiSettings` in `packages/common/lib/ai-provider-tracks.ts`, which records
the event: Desktop Main (the AI settings IPC handlers), the `studio ui` server (its `/ai-settings`
routes) and the CLI (`/connect`, `/disconnect` and switching providers in `studio code`, and `studio
push` connecting Spacefast). A connection, disconnection or selection emits only when it changed
the settings; a connection the provider refused (or that failed) always emits, with `success=false`
and a `failure_reason`: `invalid` (the key or token was rejected, or what came back from a sign-in
was incomplete or expired), `denied` (the user declined on the provider's site), `ineligible` (the
account's plan doesn't include it, such as a GitHub account without Copilot), `unverified` (the
provider couldn't confirm the account) or `other` (anything else, such as a network failure). This
is the one settings event that fires without a change, so filter on `success=true` to count changes.
The WordPress.com sign-in itself is not recorded here: it has the `studio_wpcom_auth*` funnel below.

`connection_method` is the id of the provider's connect method, which tells a subscription from an
API key: `api-key` (Anthropic, OpenAI, Gemini, Meta, xAI), `setup-token` (a Claude subscription),
`chatgpt` (a ChatGPT plan), `grok` (SuperGrok or X Premium), `github` (a GitHub Copilot plan),
`sign-in` (WordPress.com and Spacefast) and `server` (a local model server). On a disconnection it is the method the account had. A
switch is any row where `previous_provider` differs from `provider`, chosen (`action=select`) or
forced (disconnecting the selected provider falls back to `wpcom`).

Before this release the event carried `provider` as the stored id (`anthropic-api-key` for
Anthropic) and a `has_anthropic_api_key` boolean, and fired once per change with no `action`. Map
`anthropic-api-key` to `anthropic` when reading across versions.

`studio_setting_instructions_change` is the one settings event Main cannot detect on its own. Classic
saves on an explicit button press, but the agentic UI autosaves on an 800 ms debounce, so by the time
the user leaves the tab the file already holds the new text and there is nothing left to compare
against — and a naive per-save event would report one edit as many changes. The renderer therefore
owns the edit-session boundary: it passes `editSession.previousContent` (the value the visit to the
tab started from) on the save that ends the session, and omits the option entirely on intermediate
autosaves, which write without recording. Main emits only when that comparison shows a real change.

#### Studio Code events

Studio Code (AI assistant) usage. The chat events are emitted by the **CLI** (the sole funnel — every
surface forks it to run a turn), `session_created` from whichever host created the session in-process
— **desktop Main**, or the **`studio ui` server** via its own `/sessions` route. All carry the shared
AI identity props described under "Property vocabulary" above. Filter by `channel` to tell desktop
(`studio-ui`) and browser (`studio-browser`) chat apart.

| Event                                | Emitted from                                                                          | Event-specific props                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_code_message_sent`           | CLI `runAgentTurn`                                                                    | `provider` (the provider serving the request: `wpcom`, `anthropic`, `openai`, `gemini`, `github-copilot`, `meta`, `xai`, `local-llm`; `anthropic-api-key` before this release), `connection_method` (how that provider is connected, the same values as on `studio_setting_ai_provider_change`, which tells a subscription from an API key), `model` (e.g. `claude-sonnet-5-5`, a WordPress.com tier `fast`/`balanced`/`strong`, or `local-model` for a Local LLM model, whose name the user chose), `model_family` (whose model it is: `studio` for the WordPress.com tiers, whose model the server picks, otherwise `anthropic`, `openai`, `gemini`, `xai`, `meta` or `other` from the model id, so GitHub Copilot turns show the vendor; before this release it was the provider id), `thinking` (the thinking level the chat picked: `off`/`low`/`medium`/`high`, or `default`), `ability_name` (predefined skill, absent for an ordinary message), `has_images`, `has_files` (booleans). One per user turn dispatched. `turn_id` is an opaque UUID shared with its completion event for exact pairing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `studio_code_turn_completed`         | CLI `runAgentTurn`                                                                    | `outcome` (`success`/`error`/`interrupted`/`max_turns`), `duration_ms`, `turn_id`, plus the same `provider`/`connection_method`/`model`/`model_family`/`thinking`. What happened inside the turn, accumulated from the agent events by `apps/cli/ai/turn-stats.ts` (attempts that pi retries count toward the same turn): `tool_calls` (tool executions that finished), `tool_errors` (of those, how many errored), `failed_tools` (sorted, de-duplicated, comma-separated names of the tools that errored, empty when none; a call to a tool the session doesn't register, which keeps whatever name the model wrote, is reported as `unknown`, so these are only Studio's own tool names or `unknown`), `skills_loaded` (sorted, de-duplicated, comma-separated names of the skills the agent loaded with the `Skill` tool, empty when none; only names of skills Studio ships, so a slash-command start shows here as well as in `studio_code_message_sent`'s `ability_name`), `edits` (successful `Write`/`Edit` calls), `model_requests` (assistant model responses), `input_tokens`/`output_tokens`/`cache_read_tokens`/`cache_write_tokens` (their summed usage, by kind; a long session's tokens are mostly cache reads, so add all four for its size), `error_kind` (only when `outcome=error`: `out_of_credits` — the 402 `studio_out_of_credits` or the monthly cost cap —, `auth`, `model_unavailable`, `rate_limited`, `network`, `other`; classified from the failure, the raw text is never sent), `site_kind` (`local`, `none`, or the remote site's provider, such as `wpcom`). These props must be registered in the Tracks Registration tool. One per turn finishing. Partially overlaps the MC Stats `recordAgentRun` bump (`packages/agent/node/agent-stats.ts`), which is a bare counter with no model or duration breakdown. |
| `studio_annotation_submitted`        | Desktop Main (`continueAiSession`) and browser server (`POST /sessions/:id/messages`) | `annotation_count` (integer, 1–100, capped at `MAX_VISUAL_ANNOTATIONS`); optional `site_id` (the resolved local site record’s opaque `tracksId`, using the existing resolver). One event after a validated annotation-bearing turn is accepted for dispatch; none for ordinary turns, pin creation/edit/discard, or preview-only drafts. Uses the existing anonymous install identity, common props, opt-out and disable gates. Contains no annotation content, selectors, nearby text, URLs, paths, image data, email data, or person identity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `studio_code_session_created`        | Desktop Main (`createAiSession`)                                                      | `has_site` (boolean — whether the session is bound to a site; the site name and path are **never** sent). Emitted only when a session is actually created, not when an empty draft is reused.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `studio_code_design_option_proposed` | CLI `pick_design`                                                                     | `catalog`, `option` (the catalog entry name), `position` (1-based display order), `is_chosen` (boolean — the model picked it itself rather than it being drawn at random; always true for directions), `options_count` (1 when the model settles the entry without asking, up to 4 when the user will pick), `is_redraw` (boolean — a further draw in the same turn after the user asked for other options), `draw_id`. One row **per entry shown**, so a four-option draw is four rows sharing a `draw_id`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `studio_code_design_option_picked`   | CLI `present_design_options`                                                          | `catalog` (passed by the model, the same value it gave `pick_design`, or `variation` for options it made itself), `options_count`, `answer_type`, `picked` (the entry name, only when `answer_type=picked`), `pick_index` (1-based position, only when picked). One per question shown.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

The design pair is a funnel too. `option_proposed` is one row per entry shown, so per-entry rates need
no unpivoting: an entry's pick rate is its `option_picked` rows (`picked=<name>`) over its
`option_proposed` rows, and `draw_id` regroups a draw when the whole set matters (e.g. what Noir was
shown against when it lost). Join the two events on `ai_session_id` and `catalog`, ordered by time, to
pair each draw with its answer; `answer_type=other_options` is echoed on the next draw as
`is_redraw=true`. `options_count=1` rows are not proposals: they are the model settling an entry
without asking, which happens when the brief already names the look or when the session cannot ask.

Both events carry `ai_session_id`, so turn position is a funnel rather than a prop: the first
`studio_code_message_sent` after a `studio_code_session_created` with the same id is a conversation's
opening turn, and counting them per id gives messages-per-session. (An `is_resumed` boolean was
dropped for this reason — every UI turn resumes a session the desktop just created, so it was always
`true` outside the standalone CLI.)

**Reading `studio_code_session_created`:** it counts sessions that got _used_, not "new chat" clicks.
`createOrReuseAiSession` hands back the newest un-prompted, un-archived draft instead of piling up
orphans, so opening a new chat and leaving it empty emits nothing — however many times it is
repeated. A session is only created once the previous one has a prompt in it. That makes the event a
sound denominator for messages-per-session, but it will read lower than any UI-level count of the new
chat affordance.

#### Onboarding & authentication events

First-run onboarding and WordPress.com login, emitted through the existing opt-out/build-gated
wrappers. Register new events/properties for documentation and integrity checks; validly named events can be queried before registration.

| Event                              | Emitted from                                                                   | Event-specific props                                                                                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_account_prompt_viewed`     | Renderer / MCP library visibility observer / CLI terminal sign-in offer        | `source`, `placement`, `intent`, `journey_id`. One per visible presentation; hidden panels and rerenders do not count.                                                                                                                                               |
| `studio_onboarding_viewed`         | Renderer visibility observer                                                   | `step` (`welcome`/`account`), `journey_id`. One per visible step presentation.                                                                                                                                                                                       |
| `studio_onboarding_complete`       | Desktop `saveOnboarding` / browser onboarding route                            | `authenticated`, optional `completion_path` (`authenticated_continue`/`continue_without_account`/`dismissed`), optional `action` (`create_site`/`log_in`) for the welcome button that was clicked, `journey_id`. Preserves the first false-to-true transition guard. |
| `studio_wpcom_auth_started`        | Desktop authenticate / browser login-URL route / CLI login / MCP library login | `source`, `auth_flow`, `auth_attempt_id`, optional `account_type`, `placement`, `intent`, `journey_id`.                                                                                                                                                              |
| `studio_wpcom_auth`                | Desktop callback / browser token-validation route / CLI and MCP token storage  | `success`, optional `failure_reason` (`access_denied`/`token_error`/`profile_fetch_failed`/`unknown`), plus matched start context. Missing context reports `source=unknown`.                                                                                         |
| `studio_wpcom_auth_cancelled`      | Browser cancellation route / CLI input cancellation                            | Matched start context. Only an observed cancellation.                                                                                                                                                                                                                |
| `studio_wpcom_auth_launch_failed`  | Desktop / browser / CLI / MCP library handoff failure                          | Matched start context. CLI may continue with its printed URL.                                                                                                                                                                                                        |
| `studio_account_journey_completed` | Renderer owning-task success handlers                                          | `placement`, `intent`, `journey_id`. One conversion marker per captured journey; join to successful auth by journey ID.                                                                                                                                              |

`placement` values are `welcome`, `account_menu`, `share`, `publish`, `add_site_connect`,
`settings_account`, `settings_ai`, `settings_usage`, `settings_sharing`, `annotation`, `cli`, `mcp_library`, `unknown`.
`intent` values are `onboarding`, `account`, `build`, `annotate`, `share`, `publish`, `connect_site`,
`usage`. These are bounded enums. No email, tokens, site IDs, paths, URLs, prompts, or error text are
sent in this context. A source such as `settings` is kept for compatibility; use placement to split
its current affordances. Anonymous installation identity is unchanged.

**Reading `source`.** It records the affordance the login started from, not the app: `ui_version` already
separates Classic from the agentic UI. `unknown` is structural, not an error — see the caveat above for
when the initiation context can't be carried to the result. Settings retains `source=settings` where already used; `placement` distinguishes its current account,
Usage and provider controls. Share and Publish retain their historical source names.

`onboarding` means **first-run** onboarding only — the agentic UI's welcome and tour. Its add-site flow
also lives under an `/onboarding/*` route namespace (`/onboarding/connect` and friends), but a login
started there is `add_site`, matching Studio Classic's add-site prompt. Watch for this when adding a
`source`: the route path is not the surface.

**CLI semantics differ.** `channel=studio-cli` rows never carry `account_type` (the CLI has no signup
path) and can't produce `failure_reason=access_denied` (there is no in-app deny step — the user pastes a
token). Account for this before aggregating across channels. The CLI's "already authenticated" early
return emits nothing, since no authentication took place.

The interactive CLI's "Log in now?" offer records `studio_account_prompt_viewed` with
`placement=cli`, `intent=account` and a random `journey_id` shared with the accepted auth attempt.
Declining the offer records no auth start or cancellation; no auth attempt has begun. A non-interactive
auth-required error is not a prompt exposure. Direct `studio auth login` starts auth without a separate
account-prompt presentation.

**MCP library auth.** The existing copy-token card records visible exposure with `source=mcp`,
`placement=mcp_library`, `intent=account` and an opaque `journey_id`. Its explicit Log in action
records `studio_wpcom_auth_started` before returning the authorization URL; the page carries the
server-generated `auth_attempt_id` in the app-only bridge, never in the browser URL. The
authorization URL carries `ref=studio-mcp-library` instead, so WordPress.com can tell a sign-in or
sign-up from the MCP library apart from other Studio sign-ins. Token storage
uses the same CLI auth helper. A matching attempt is consumed once; parallel cards match by ID.
Expired, missing, replayed or restarted context remains unknown. An explicit token retry after an
observed validation failure starts a fresh attempt, retaining the card's journey. These login-only
events omit `account_type`; they do not establish signup or new-account creation.

The card has no cancellation action. Closing it, an abandoned authorization page, a restart or an
unobserved browser fallback produces no synthetic cancellation or auth outcome. A handoff failure
is recorded only if URL preparation fails or both the host handoff and browser fallback throw.
This generic account placement has no intended site/workflow task, so it emits no onboarding or
account-journey completion. Other MCP tools that only require authentication emit no auth starts.
`studio_mcp_session_start` remains reach only. Existing anonymous installation identity, opt-out and
disable paths apply; auth context contains no token, account/site identifier, path, URL or raw error.

Each `failure_reason` does mean the same thing in both channels, so the values themselves aggregate
cleanly: `profile_fetch_failed` is always the `/me` lookup (the request or its schema), and `unknown` is
always a failure neither emitter anticipated — in practice the config write. Only the availability of a
reason differs, per above.

#### Invite events

The "Invite a friend" dialog of the account menu, where a signed-in person gets their invite link.
These cover the sharing side only: what a friend does with the link is recorded by WordPress.com.
Neither event carries the invite link or its code.

| Event                         | Emitted from             | Event-specific props                                                                                                                                       |
| ----------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_invite_dialog_opened` | Renderer (account menu)  | None. One per "Invite a friend" click.                                                                                                                     |
| `studio_invite_link_shared`   | Renderer (invite dialog) | `method` (`copy` for either copy button, `x` for the X share). One per click, sent before the copy or the handoff to the browser, whether or not it works. |

### How to add a new event

1. Add the event name to `TRACKS_EVENTS` in `packages/common/lib/record-tracks-event.ts`.
2. Emit it via the appropriate wrapper (`apps/studio/src/lib/tracks.ts`,
   `apps/cli/lib/tracks.ts`, or the `recordAnalyticsEvent` IPC handler / `Connector.trackEvent` from a
   renderer). Prefer a standardized property name from the vocabulary above; only add a custom prop when
   none fits, and flag it.
3. **Name it per the Tracks convention** — `<source>_<context>_<optional subcontext>_<action>`, at least
   three underscore-separated segments, matching `^[a-z_][a-z0-9_]*$` (lowercase, digits, underscores). A
   name that violates this is silently routed to the `tracks_rejects` table and never appears in the normal
   Live View — check the "Filter for only rejected events" box to spot it. This is separate from
   registration below: it is a hard ingestion gate, not documentation. (`studio_telemetry` — source +
   context with no action — was rejected this way until renamed to `studio_setting_telemetry_change`.) The
   `TRACKS_EVENTS` naming guard test in `record-tracks-event.test.ts` enforces this at CI time.
4. **Register the event and all its eventprops** via the Tracks Registration tool. Registration adds
   documentation and CI integrity checks — it does not gate collection or queryability (a validly-named
   event is already queryable in Superset without it). Register every prop the event carries, including the
   wrapper-attached common props (`channel`, `is_a11n`, `is_test`, `platform`, `arch`, `app_version`, `ui_version`);
   only the reserved Tracks defaults (timestamp, etc.) come for free.
5. Add a row to the event catalog above.

## Testing

What fires depends on the build, so pick the right method:

- **Unit tests (primary).** The wrapper logic — opt-out gating, common props, `is_a11n` resolution,
  origin/`channel` resolution, and the `__ENABLE_CLI_TELEMETRY__` gate — is covered by
  `packages/common/lib/tests/record-tracks-event.test.ts`, `apps/studio/src/lib/tests/tracks.test.ts`,
  and `apps/cli/lib/tests/tracks.test.ts`. These stub the build flag, so they verify the behavior
  without any build. Run: `npm test -- <path>`.
- **Studio Code events in a dev run.** These fire from the CLI child the agent run-manager forks.
  That fork normally discards the child's stdout (agent events travel over IPC), so its logging would
  be invisible; in a dev run it inherits stdout instead, and the `Would have recorded…` lines appear
  in the **Main-process terminal** — not the renderer console, and not the browser devtools.
- **`studio_app_launch` in a dev run.** Fires from the desktop Main process, which has no
  `__ENABLE_CLI_TELEMETRY__` gate, so a plain `npm start` logs `Would have recorded… studio_app_launch`
  in the **Main-process terminal** (the shared core no-ops the network send in dev/E2E).
- **`studio_site_start` in a dev run.** It fires from the CLI, whose build-time
  `__ENABLE_CLI_TELEMETRY__` gate is compiled to `false` in dev builds. The CLI wrapper treats
  `NODE_ENV === 'development'` as an escape hatch, though, so during a plain `npm start` a UI-triggered
  site start logs `Would have recorded… studio_site_start` in the **`npm start` terminal** (echoed as
  `[CLI - <siteId>] …`), the same way the desktop logs `studio_app_launch` — the shared core still
  no-ops the network send. To exercise it against a dev build **outside** a dev run (e.g. a standalone
  CLI invocation) **without** rebuilding, set the runtime override `STUDIO_FORCE_CLI_TELEMETRY=1`, and
  run the CLI directly in a terminal:

  ```
  # pick a site that is OFFLINE in `studio list` — `start` no-ops on an already-running site
  # ("WordPress server is already running") and never reaches the event.
  node apps/cli/dist/cli/main.mjs stop --path <site>   # ensure it's stopped
  STUDIO_FORCE_CLI_TELEMETRY=1 STUDIO_DEBUG_TRACKS=1 \
    node apps/cli/dist/cli/main.mjs start --path <site>
  ```

  Look for `Tracks event URL: https://pixel.wp.com/t.gif?_en=studio_site_start…` in the terminal.
  (Add `NODE_ENV=development` to also print the `Would have recorded… studio_site_start` line.)

  Gotchas, each of which silently produces no output:

  - **Watch the terminal, not a log file.** The line is `console` output from the CLI child; it goes to
    the terminal that ran it — for the desktop path, that's the `npm start` terminal, not
    `~/Library/Logs/Studio/`.
  - **`channel`** is `studio-cli` standalone, or the value in `STUDIO_TRACKS_ORIGIN` (with
    `ui_version`) when the host sets one — `studio-ui:v2` as the desktop injects when it spawns the
    CLI, `studio-browser:v2` under `studio ui`.

- **The browser UI (`studio ui`).** Build the UI first (plain `cli:build` does not rebuild `apps/ui`):

  ```
  npm run cli:build:ui
  STUDIO_FORCE_CLI_TELEMETRY=1 STUDIO_DEBUG_TRACKS=1 NODE_ENV=development \
    node apps/cli/dist/cli/main.mjs ui --no-open
  ```

  `studio_app_launch` logs as the server comes up; drive the UI at `http://localhost:8081` for the
  rest. Everything prints in the terminal that ran `studio ui`, with `channel: studio-browser`,
  `ui_version: v2`:

  - Events the server records itself (the launch event, renderer events posted to
    `/api/analytics/event`, settings changes, session creation) log directly.
  - Events from forked CLI children (site start/stop, import/export, preview CRUD) log because
    `createCliRunner` inherits the child's stdio in a dev run — `NODE_ENV=development` or
    `STUDIO_DEBUG_TRACKS` — and echoes Tracks lines from commands that capture output.

- **WordPress Studio Cloud.** A dev run (`npm -w @studio/ui run dev:live`) logs
  `Would have recorded Tracks event: …` in the browser console, the agent's events in the shared worker's console
  (`chrome://inspect/#workers` in Chrome). A production build (`build:live`) served on
  `localhost` sends the real pixel with `is_test=true`; look for `pixel.wp.com/t.gif` requests in the
  network panel.
- **Live pixel to `pixel.wp.com`.** Only a shipped npm/prod build sends the real request (dev, test, CI and E2E runs always
  no-ops). Confirm server-side by querying `tracks.prod_events` in Superset.

## Privacy / GDPR

The install UUID is a persistent pseudonymous identifier. Anonymous events (`_ut=anon`) carry it;
linked events carry the WordPress.com user id instead, which is personal data, so they are no longer
anonymous. Linking goes forward only: nothing is linked before the person has seen the disclosure
(onboarding or the usage notice), and a linked event carries no id an anonymous event also carries,
so past anonymous events can't be tied to the account. WordPress Studio Cloud has no such notice: it
links every event, says so in its Settings, and records nothing before sign-in. Standalone CLI use stays anonymous. No other
account detail is sent, and events still carry no site names or paths. Analytics defaults ON with an
opt-out in Settings and onboarding; opting out stops linked and anonymous events alike, so someone who
opts out from the notice never has anything linked. `is_a11n` is a boolean flag, not an identifier.

A consequence for analysis: an account journey that starts logged out and finishes logged in (a
sign-in) can't be joined across the sign-in by `journey_id` or `auth_attempt_id`, because the linked
outcome carries its own values.

### Account journey result meaning

`studio_account_journey_completed` carries `completion_kind`: `ai_response`, `ai_edit`,
`preview_create`, `preview_update`, `sync_push`, or `sync_pull` (the completed pull in connect-and-pull).
A successful AI turn reports `ai_response`; it reports `ai_edit` only when that same turn has a
successful Write/Edit call. Missing edit statistics do not establish an edit. Neither kind proves a
successful site build, correctness, or satisfaction. Preview kinds follow the requested create/update
operation; they do not describe preview inventory.

For AI, the UI generates an opaque UUID at dispatch and passes it through the existing session input
payload. The CLI uses it as `turn_id` in its existing start/completion events and returns it with the
turn's edit summary over the existing JSON transport. The UI emits a journey marker only for a
successful exact-turn match, including queued sends. Missing or reordered unrelated results cannot
complete another turn's journey. Reload loses the in-memory attribution; it is not reconstructed.

Journey expiry is checked at task start and completion, 24 hours from authentication initiation.
Auth callback context lasts as long as the process that started the sign-in. Account changes invalidate waiting task attribution.
Retried authentication can refresh initiation; a query must use the matching initiation window, not
24 hours after a successful callback. Failed/cancelled/unobserved auth outcomes remain separate;
missing context is unknown. Handoff failure is a diagnostic that can overlap later CLI success.

These random correlation IDs increase behavioral linkability within the existing anonymous
installation identity. New properties contain no account/site identifiers, content, credentials,
paths, URLs, or raw errors. The existing sender, opt-out and environment gates remain authoritative.
See [account event validation](analytics-tracks-release-checklist.md) for the release checks.

The optional numeric `journey_started_at` is captured at authentication initiation and accompanies
that attempt and its task marker. It is the same millisecond clock used for the 24h expiry check;
a retry refreshes it. Correlation requires matching journey, placement, intent and initiation timestamp,
with task completion after successful auth and no later than initiation plus 24h. This adds timing
metadata, not a new identifier, destination or identity mechanism.

### Getting started tour

The renderer sends these through the existing connector and host Tracks wrappers, including the
normal analytics opt-out and development/test gates.

Both events carry `tour_version` (string `"1"`), `step` (stable ID), `step_index` (starting at 1),
`step_count` (11), `attempt_id` (random UUID), `source` (`automatic` or `replay`) and `variant`
(`default`, `sidebar_closed`, `blocked`, `ready`, `offline`, `provider_error`, `connect`, `quota_error`,
`provider_blocked`, `beta_access`, `payment_method`, `credits`).

Version 1 orders the steps as `intro`, `create`, `create-design`, `create-blueprint`, `composer`,
`wpcom-connect`, `annotate`, `annotate-tools`, `annotation-context`, `publish`, `more-sites`.
A fresh install starts at `create` (2). The introduction applies to a replay with an existing
site. Optional steps keep their positions, so gaps in the indices are normal. Bump
`TOUR_VERSION` when the steps or their order change.

| Event                            | When                                                                                                            | Additional properties                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio_walkthrough_step_viewed` | Each time a popover becomes visible, including on return to a previous step or after resuming.                  | None                                                                                                                                                                                                                                                                                                                                                                                          |
| `studio_walkthrough_action`      | A tour button or highlighted target is activated, a tip is dismissed, authentication finishes or the tour ends. | `action` (`next`, `target_clicked`, `dismiss`, `skip`, `escape`, `finish`, `add_site`, `connect`, `authenticated`, `authentication_failed`, `resume`, `try_annotate`, `abandon`), optional `outcome` (`completed`, `skipped`, `more-sites`, `publish`, `annotate`, `annotating`, `paused`, `resumed`, `abandoned`), optional `elapsed_ms` since the most recent view of this step and variant |

An attempt spans route changes and Settings/authentication in one running UI. Explicit replay
starts a new attempt. A page reload or app restart starts a new attempt at the saved step.
`source=automatic` includes resumed attempts, so it is not a first-install marker.
A primary button that activates the highlighted control can emit both `next` and
`target_clicked`. Count unique attempts per action and per step to measure reach.

Measure reach separately for anonymous installations and signed-in accounts. Report attempts
within each identity type, tour version and source. After the usage notice, WordPress Studio
attributes signed-in events to the WordPress.com account and scopes the attempt ID to that
account on that installation. Signing in during a tour therefore splits its observable activity
across two identities. Keep those populations separate when counting attempts and drop-off.

An explicit skip records `skipped`. Leaving an unfinished attempt records `abandoned` against
the last visible tip. This includes closing the app or page, closing site creation with no
site, dismissing the pause notice and starting another attempt. Pausing alone records `paused`.
Exit delivery is best effort, so report an observation window for attempts without a terminal
event. A user can resume saved progress in a later attempt.

Measure subsequent site creation, account connection, chat, annotation and publishing within
the same Tracks identity and a stated time window. Those events carry their own identifiers.
An anonymous identity represents an installation. A signed-in identity can span installations,
so a time-based match supports account-level attribution only. A sent prompt records a
resolved dispatch. Use turn completion to measure agent success.
