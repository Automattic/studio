# AI Instructions

WordPress Studio - Electron desktop app for managing local WordPress sites. Built with React + TypeScript, runs sites with a bundled native PHP binary.

Use **WordPress Studio** in full every time you name the app in user-facing copy, documentation, PR descriptions, and replies to the user (including progress updates). This applies after the first mention and when the user calls it “Studio.” Preserve literal commands, package names, and identifiers such as `studio ui` and `@studio/ds`. Call the message entry area the **composer** in UI copy and documentation. Use **chat** for the conversation.

## Code reviews

For every code review, follow the repository's [Rich Review skill](.agents/skills/rich-review/SKILL.md) (`$rich-review`). If skill discovery is unavailable, read the linked file directly.

## Essential Commands

**Dev/Build**: `npm start` | `npm run cli:build` | `node apps/cli/dist/cli/main.mjs` | `npm -w @studio/ui run build:live` (Studio Cloud's browser app, see `apps/live/README.md`) | `npm -w @studio/ui run playground` (real `apps/ui` components with sample data and no backend, light and dark: chat transcript, preview animation; see `apps/ui/src/dev/README.md`)
**Test**: `npm test [-- path/to/test.test.ts]` | `npm run e2e` | every kind of test, its prerequisites, what CI runs and where a new test goes: [docs/testing.md](docs/testing.md)
**Quality**: `npx oxlint --fix <files>` and `npx prettier --write <files>` (on the files you modified; stylesheets: `npx eslint --fix <files>`) | `npm run knip` (unused files, exports and dependencies across the repo; runs in CI)
**Before calling a change done**: lint and format the modified files, run `npm run typecheck` and the relevant tests, and check any UI or CSS change in both light and dark color schemes.
**Package**: `npm run make` (builds installers for current platform)

**Reloading under `npm start`**: renderer changes hot-reload, and main process changes, new IPC handlers included, rebuild and relaunch the app on their own. After a preload change, reload the window. CLI changes need `npm run cli:build`.

## Working in a shared checkout or worktree

- Check `node -v` and `npm -v` in the shell that will run the checks. Use the Node version in `.nvmrc` when available (`nvm use` from the repo root). A new worktree can start with a different Node on PATH. The repo requires Node 24+ and npm 11+.
- While iterating, run the affected test files together in one `npm test -- <paths>` command. When multiple agents share a machine, try `npm test -- --maxWorkers=2 <paths>` and stagger large test runs, typechecks and builds. Keep the full post-change verification above.
- For repeated renderer edits, keep the freshly built `studio ui` server running and use [browser hot reload](apps/ui/README.md#development). Confirm both servers belong to this checkout. Rebuild and restart the backend when its inputs change. Stop your dev server before the final `npm run cli:build:ui` and check the built app in both themes.
- Run one build per output directory at a time. `cli:build:ui` and `cli:build:mcp-ui` each build the CLI too. Running `cli:build` alongside either can erase files the other build is writing.

## CLI Commands

Commands run the built CLI, so build it first to test your changes: `npm run cli:build && node apps/cli/dist/cli/main.mjs <command>`

- **Auth**: `auth login|logout|status` - WordPress.com OAuth (tokens valid 2 weeks)
- **Preview Sites**: See `apps/cli/commands/preview/`
- **Local Sites**: See `apps/cli/commands/site/`
- **Agentic UI (`apps/ui`)**: To verify UI changes, run `npm run cli:build:ui && node apps/cli/dist/cli/main.mjs ui --no-open`, then open http://localhost:8081 with a browser tool (Playwright/Chrome MCP) in both color schemes. `cli:build:ui` builds `apps/ui` and the CLI; plain `cli:build` builds only the CLI. Default port 8081 (`--port` to override). In Amp orbs 8081 is already in use, so pass another port (e.g. `--port 8099`).
- **MCP Apps (`apps/mcp-ui`)**: `npm run cli:build:mcp-ui` builds the pages into the CLI; plain `cli:build` leaves them as they were. Verify it in an agent app that renders MCP Apps, in light and dark; the WordPress library opens from the ChatGPT app's sidebar once the Studio plugin is installed.

## Capturing Studio (screenshots and video)

`tools/capture-harness` (`@studio/capture-harness`) captures stills and recordings of the Studio app from a **scene** (sites, from a backup or a Blueprint, plus made-up account data), a **script** (steps, crop, annotations) and a **look** (window, color scheme, frame, output sizes), each a JSON file with a schema. Use it for docs images (`npm run screenshots` in `docs/user`), marketing and social stills, and screen recordings, rather than ad-hoc Playwright. The workflow for agents (`inspect` for locators, `validate`, `capture --json`) is in `tools/capture-harness/SKILL.md`. Signed-in captures sign in as a made-up demo person (`personas/`), so they need no account, never a person's login; the harness blocks anything that would change an account.

## Translating Missing Strings

At code freeze, the release author has an agent translate the UI strings GlotPress has no translation for yet, into every locale, as AI translations that GlotPress translations later replace. The workflow is in `scripts/ai-translations/SKILL.md`.

## Agent Evals (Studio Code)

`scripts/eval/` holds a promptfoo suite that runs the real Studio Code agent end-to-end (`npm run eval`, view results with `npm run eval:view`; requires `studio auth login`). See `scripts/eval/README.md` for the case list and how to add tests.

**Run the affected evals whenever you change agent-facing behavior**: the agent's system prompt, tool definitions/descriptions, tool result shapes, or agent skills/instructions. This cuts both ways: run the evals to catch behavior regressions, and check whether eval assertions need updating alongside your change — a tool result format change silently breaks assertions even when the agent behaves correctly.

Prefer targeted runs: `npm run eval -- --filter-pattern "<case>"`. The full suite takes ~25 minutes, consumes AI credits, and creates/deletes real local sites (it runs sequentially for that reason) — reserve it for system-prompt changes, which affect every case.

## Architecture

**Electron 3-Process**: Main (Node.js) → Preload (IPC bridge) → Renderer (React)
**Main Process** (`apps/studio/src/`): IPC handlers, windows and menus, updates, storage, the `wp-studio://` protocol, migrations. Site operations run in the CLI; logic shared with `studio ui` lives in `@studio/common`
**Renderer**: the `apps/ui` React app (see Directory Structure), built into the Desktop app and loaded by the main process
**CLI** (`apps/cli/`): native PHP site servers, yargs commands, child process of desktop app
**Browser UI** (second front end, alongside Electron): `studio ui` starts `@studio/local` (Express + SSE), which serves the `apps/ui` React app and forks the CLI for site and agent operations.
**Studio Cloud** (third front end): the `apps/ui` React app as a static site, with `@studio/live` as its backend in the browser: the user's WordPress.com sites worked on over SSH, and the agent in a shared worker.

## Directory Structure

Read a folder's README, where it has one, before changing it.

- **`apps/studio`**: the Desktop app's main process and preload script
- **`apps/cli`**: the CLI, which runs every site operation and the agent
- **`apps/ui`**: the React app shown by the Desktop app, `studio ui` and Studio Cloud
- **`apps/local`**: the HTTP and SSE backend of `studio ui`, bundled into the CLI
- **`apps/live`**: Studio Cloud's backend, which runs in the browser
- **`apps/mcp-ui`**: the pages agent apps show for `studio mcp` ([how they fit](docs/design-docs/studio-apps-and-surfaces.md))
- **`apps/wordpress-plugin`**: the plugin WordPress Studio installs on live sites ([design](docs/design-docs/wordpress-studio-plugin.md))
- **`packages/agent`**: the Studio Code agent: its protocol, core, and Node and browser runtimes
- **`packages/blueprints`**: opens, checks and changes WordPress Blueprints
- **`packages/blocks-engine`**: turns a page's HTML into block specs
- **`packages/common`**: Electron-free code shared by the Desktop app, `studio ui` and the CLI
- **`packages/ds`**: the design system: primitives, theme, icons and hooks
- **`packages/images`**: reads, writes and edits images in Node and the browser
- **`packages/providers`**: the services Studio holds an account with, such as WordPress.com and Anthropic ([design](docs/design-docs/providers.md))
- **`packages/snapshots`**: incremental snapshots of a folder, which site checkpoints use
- **`tools/`**: the capture harness, lint plugin, and performance tools

## Key Patterns

**IPC**: `apps/ui` `ipc` connector → `window.ipcApi.*` → Preload (contextBridge) → Main `ipc-handlers.ts` → `@studio/common` or the CLI
**Sites** (`apps/studio/src/lib/sites.ts`): Main keeps no copy of the site list. It asks the CLI (`site list`, or the config file via `@studio/common/sites/site-path` when only a path or name is needed). A site's record holds Studio's own settings for it (sort order, auto-start) and its connections, so they go with it when it is deleted

## Tech Stack

**Frontend** (`apps/ui`): React 19, TanStack Query + Router, Base UI with Studio's own primitives and theme (`@studio/ds`: tokens, base styles and the appearance logic), `lucide-react` plus custom icons in `@studio/ds/icons`, TypeScript, Vite
**Main**: Electron
**CLI**: native PHP binaries, WP-CLI, @wp-playground/blueprints (Blueprint types and schema validation)
**Dev**: electron-vite, electron-forge, Vitest, Playwright
**Other**: Sentry, wpcom, zod, yargs

## Build & Distribution

**Build**: CLI (`vite build --config apps/cli/vite.config.dev.ts`) → Electron (`electron-vite build --config apps/studio/electron.vite.config.ts`) → Package (`electron-forge make --config apps/studio/forge.config.ts`)
**Platforms**: macOS (x64/ARM64 DMG), Windows (x64/ARM64 MSIX), Linux (DEB)
**Bundling**: Rollup (main), Vite (renderer with code splitting), ASAR (resources)

## Conventions

**Files**: React components (PascalCase), utils (camelCase), tests (.test.ts/.tsx)
**Theming / colors (CSS)**: Use the theme tokens in `packages/ds/theme/tokens.css` (`--foreground`, `--muted-foreground`, `--border`, `--muted`, `--accent`, …) for color; they follow the color scheme and the Appearance settings, and lint rejects literal colors in CSS. Type, radius, motion and shell metrics have tokens there too (`--text-*`, `--font-weight-*`, `--radius-*`, `--motion-*`, `--control-size`). See the `apps/ui` README.

**Tests**: Pick the level and place of a new test with [docs/testing.md](docs/testing.md#where-a-new-test-goes). In `apps/ui`, behavior tests render the real providers over the in-memory fake connector (`src/test/`), query by role and don't `vi.mock` app modules (Testing section of `apps/ui/README.md`).
**UI primitives** (`packages/ds/primitives/`, imported from `@studio/ds`): Button, IconButton, Dialog, Menu, Select, Field, Tooltip… built on Base UI and styled with the theme tokens. Feature code uses these rather than Base UI directly wherever a primitive exists; `@wordpress/ui`, `@wordpress/components`, `@wordpress/dataviews` and `@wordpress/theme` are not used (lint-enforced). Primitives sit in the `ui` cascade layer, so a feature's CSS module overrides them without specificity tricks; change a button's resting fill with `--button-background`, not `background-color`. Primitives import nothing from app code (`data/`, `features/`, the router; lint-enforced). The primitives README (`packages/ds/primitives/README.md`) says which primitive fits a need and how to restyle one.
**Settings**: Follow the [settings row guidelines](apps/ui/src/features/settings/README.md) when adding or editing a setting.
**Menus and dropdowns**: Follow the [menu guidelines](packages/ds/primitives/menu/README.md) when adding or changing a dropdown. Apply the [shared control feedback rules](packages/ds/primitives/README.md#control-feedback) to buttons, triggers, and menu rows.
**Composer commands**: Before adding or changing a command tray row, follow the [composer command tray guidelines](apps/ui/src/features/composer/README.md).
**Copy actions**: Before adding a clipboard button or menu item, follow the [copy action guidelines](apps/ui/src/features/clipboard/README.md).
**Notifications**: Before adding or changing a toast or persistent notification, follow the [notification pattern](apps/ui/src/features/notifications/README.md). For inline field errors, follow the [field guidelines](packages/ds/primitives/field/README.md). For alerts and notices, follow the [alert guidelines](packages/ds/primitives/alert/README.md).
**Dialogs**: Before adding or changing a dialog, follow the [dialog guidelines](packages/ds/primitives/dialog/README.md).
**Icons**: `lucide-react`, or a custom glyph from `@studio/ds/icons`. By default, [match the icon to its label’s color](packages/ds/icons/README.md#color). A new generic glyph goes in `packages/ds/icons` as its own file, not as inline `<svg>`/`<path>` in feature code.
**IPC Handlers** (`apps/studio/src/ipc-handlers.ts`): every export is registered as a handler under its name, as `handlerName(event, ...args)` | Fire-and-forget handlers (called with `ipcRenderer.send`) are listed in `IPC_VOID_HANDLERS` in `apps/studio/src/constants.ts`
**Storage**: Read `~/.studio/config.json` with `readConfig()` and change it with `updateConfig( ( config ) => { … } )`, both from `packages/common/lib/config/store.ts`. `updateConfig` is the one writer: it locks the file, migrates it, and keeps the sections other builds wrote. Keep its callback short, free of network requests and of other `updateConfig` calls. Changing the shape of stored data needs a `CONFIG_VERSION` bump and a migration step; adding an optional field needs neither. The sections and the rules for changing them are in `packages/common/lib/config/README.md`.
**i18n**: `@wordpress/i18n` (`__()` function), `packages/common/translations/`, `<I18nProvider>` (renderer), `loadTranslations()` (CLI)
**i18n - Translate at call time**: Call `__()`, `_x()`, `_n()` and `_nx()` inside a function, as in `const getLabel = () => __( 'Label' )`. A module-level call runs on import, before the locale loads, so its string stays in the wrong language. `apps/cli` is exempt because it loads the locale before importing modules. Enforced by the `studio/no-module-level-translations` lint rule.

## WordPress Studio Paths

**App Data:** All platforms use `~/.studio/` (user's home directory), or `DEV_CONFIG_DIR` when set. Resolve paths via the helpers in `packages/common/lib/well-known-paths.ts` (`getConfigDirectory`, …) rather than hardcoding.

- `~/.studio/config.json` — the one config file the Desktop app, `studio ui`, the CLI and `studio mcp` share: sites, previews, preferences, sign-ins, session metadata (see `packages/common/lib/config/README.md`)

**Logs:**

- macOS: `~/Library/Logs/Studio/`
- Windows: `%APPDATA%\Studio\logs\`

**Sites:**

- All platforms: `~/Studio/` (user's home directory)

## Git & PR Conventions

**Branches**: Create from `trunk` using dash-separated lowercase names. Include a verb for clarity. Examples: `new-dark-mode`, `improve-agent-instructions`, `fix-login-bug`, `add-logout-button`. For Linear issues: `stu-123-update-sync-feature`.
**Commits**: Single-line messages. Clear and descriptive. Focus on "what" and "why", not "how"
**Code comments**: Before pushing the changes, remove any verbose code comments that narrate what the change does or why it was made (e.g. `// Added this to fix X`, `// Changed from Y to Z`, restating the code in prose). Such explanation belongs in the PR description, not the source. Only keep comments that a future reader genuinely needs — non-obvious rationale, gotchas, links to context — and match the comment density and style of the surrounding code.
**PRs**: Create PR against `trunk` branch. Use the template from `.github/PULL_REQUEST_TEMPLATE.md` (include Related issues, How AI was used in this PR, Proposed Changes, Testing Instructions, Pre-merge Checklist). In **Proposed Changes**, focus on the intent of the change and the user impact (the "why" and how the user experiences it) — do not list modified files or describe implementation mechanics; the diff already shows that. CI passes before merge.
**Screenshots**: Every PR that changes what Studio shows (layout, styling, copy, icons, new or changed controls) includes screenshots in its **Testing Instructions**: before and after, in both light and dark color schemes, cropped to the changed area with enough of the app around it to place it. Capture them with `tools/capture-harness` (`npx studio-capture inspect --screenshot <file>`, or `capture` with a script; see **Capturing Studio** above), or a browser tool on `studio ui`. Keep them out of the repo (`--out /tmp/...`) and attach them to the PR description, not as committed files. A PR with no visible change needs none.
**Updating a branch**: Prefer merging `trunk` into it and adding new commits over rebasing and force-pushing, so pushed history stays intact for reviewers.

## Autonomous Agent (Agent Sandbox) Runs

Studio issues on the **Studio App & CLI** Linear team (`STU-*`) can be picked up by the Agent Sandbox. The pipeline triages the assigned issue and invokes the agent, which opens a PR autonomously, headless, in a sandbox. If you are that agent:

- **Stay in scope.** Touch only the files the issue requires. Prefer the smallest change that resolves it; avoid unrelated refactors.
- **Verify before claiming done.** Run the checks in **Before calling a change done** above. e2e (`npm run e2e`) usually isn't runnable in the sandbox — rely on unit tests; if it is available, run it last, after everything else passes. If the toolchain or a dependency install is unavailable in the sandbox, say so explicitly — never assert a change is verified when it isn't.
- **Verify UI changes in the browser, and screenshot them.** `apps/ui` (Agentic UI) is verifiable headless — serve it via `npm run cli:build:ui && node apps/cli/dist/cli/main.mjs ui --no-open` (http://localhost:8081) and inspect it with a browser tool, in light and dark, or use the capture harness's browser driver (`tools/capture-harness/SKILL.md`). Include before/after screenshots in light and dark in the PR description, as **Screenshots** under Git & PR Conventions describes. When you can't capture them or attach them to the PR, say which are missing and why, and add this line to the PR description so reviewers don't miss it: `> ⚠️ Visual change: needs human review in light + dark mode.`
- **Agent-behavior changes need evals.** If you touch the Studio Code system prompt, tools (including their result formats), or agent skills, update the affected assertions in `scripts/eval/promptfoo.config.yaml` and run them (`npm run eval -- --filter-pattern "<case>"`). Evals need `studio auth login`; when auth is unavailable in the sandbox, say so in the PR and flag it for a human eval run instead of skipping silently.
- **Open a draft PoC for big or speculative work.** If the change adds a new dependency, spans a new architectural boundary (e.g. a new IPC handler + connector method + UI), or touches many files, open it as a draft Proof of Concept (see below) instead of merge-ready.

## Large & Exploratory Contributions (Vibe-Coded Features)

If you've built a substantial new feature — especially one generated with AI assistance or built rapidly without prior team alignment — treat your PR as a **Proof of Concept** rather than a merge-ready change:

- **Open the PR as a draft** and add the `Proof of Concept` label. This signals the team that the PR is intended as directional guidance rather than production-ready code.
- **Open a companion issue first** (or reference an existing one). The CONTRIBUTING.md recommends this for new features — it lets the team review the plan before implementation work begins.
- **Describe intent clearly in the PR body**: What problem does this solve? What tradeoffs were made? What would need to change before this could be merged into core?
- **Don't expect a fast merge path**: Proof of Concept PRs are valuable as starting points and discussion anchors, but the team will likely want to revisit architecture, tests, and polish before landing them.
- **Keep scope visible**: If the change touches many files or crosses architectural boundaries (e.g., new IPC handlers + new connector methods + new UI), call that out explicitly so reviewers know what they're evaluating.

## Common Pitfalls

**Three Connectors, One Feature**: `apps/ui` reaches its backend through three connectors: `ipc` (Desktop app), `local` (`studio ui`) and `live` (Studio Cloud). A method missing from one fails silently there, so support all three: write the operation once in `@studio/common` and keep the IPC handler and the `apps/local` route thin wrappers. Where a front end can't do something, hide its controls with a capability or an optional method. See [Capabilities](docs/design-docs/studio-apps-and-surfaces.md#capabilities).

**A Live Site Behaves the Same in Every App**: When a change gives live sites a behavior in one app, give it to the others in the same change. Gate it on what the site offers, not on which app shows it. See [Surfaces](docs/design-docs/live-mode.md#surfaces).

**One Implementation Per Site Operation**: Every surface, the agent's tools included, runs push, pull, import and the other site operations through their CLI command. When a UI needs something a command lacks, extend the command. `runCommand` also runs without a terminal, so prompts belong in the yargs handler. See [How the CLI and Studio apps communicate](docs/design-docs/cli-host-communication.md).

**One Copy of State**: Sites and settings live in the config file. In the Desktop main process and `apps/local`, read them when you need them and leave caching to the UI's TanStack Query cache, because copies drift.

**Gate App-Specific Agent Tools**: The agent also runs in a terminal and behind `studio mcp`, where no Studio UI is attached. Gate a tool that needs one app, and its mentions in the system prompt, on what the host provides (such as `host.ui`), and test both branches. See [Tools](packages/agent/README.md#tools).

**What the App Can Do, the Agent Can Do**: A new command, preference or change to the UI store needs a way for the agent to do the same, or a reason why it can't. `apps/ui/src/features/commands/agent-coverage.test.ts` and the two lists in `packages/agent/core/ui-settings.ts` fail until it has one. See [Controlling the app](packages/agent/README.md#controlling-the-app).

**Agent Tools Reach a Site Through `SiteAccess`**: A tool that reads or writes a site's files, runs WP-CLI on it or opens its pages gets the site from `openSite` or `openSiteOf` (`packages/agent/core/site-access.ts`) and works through what it returns. Going around it works on local sites and breaks live ones, with no test failing. See [Working on the server](docs/design-docs/live-mode.md#working-on-the-server).

**Where Agent Guidance Goes**: Before adding text for the agent, check whether code can do the job. What is true for every bot goes in the system prompt, what only Studio's own agent needs in `packages/agent/core/studio-agent-instructions.ts`, procedures in skills, and facts about one tool in its description. See [Tools](packages/agent/README.md#tools).

**Context Isolation**: Renderer is sandboxed - direct Node.js API access not available. `apps/ui` reaches Main through its `ipc` connector (`window.ipcApi.*`).

**Port Conflicts**: Site servers allocate ports dynamically, so get port numbers from the port-finder utility.

**Bundled Workspace Packages**: The apps bundle the workspace packages and their dependencies. One that can't be bundled, such as `playwright`, is also listed in the app with the same range. See [Dependencies](docs/code-contributions.md#dependencies).

**pi Upgrades Bring New Models**: With every pi upgrade, check the models each provider's `descriptor.ts` recommends against those pi added or dropped. See [Models](docs/design-docs/providers.md#models).

**Playground Package Versions**: Pin `@wp-playground/*` and `@php-wasm/*` to exact versions, bump them together, and import only types from `@wp-playground/blueprints`. Ranges install duplicate copies, and a runtime import adds about 100 MB to the CLI. See [Playground packages](docs/code-contributions.md#playground-packages).

## Detailed Documentation

For in-depth information, see these docs:

- **CLI Design**: `docs/design-docs/cli.md` - CLI architecture, installation, IPC communication, data flow
- **CLI ↔ App Communication**: `docs/design-docs/cli-host-communication.md` - How operations publish their state and activity to every Studio app, and the principles behind it
- **Custom Domains/SSL**: `docs/design-docs/custom-domains-and-ssl.md` - Proxy server, certificates, hosts file
- **Experimental Features**: `docs/design-docs/experimental-features.md` - How unfinished features stay off by default, and how people try them. Put new flags in its list rather than adding a one-off variable
- **Analytics (Tracks)**: `docs/design-docs/analytics-tracks.md` - Tracks vs MC Stats, anonymous identity, opt-out, event catalog
- **Localization**: `docs/localization.md` - GlotPress workflow, translation process
- **Release Process**: `docs/release-process.md` - ReleasesV2 + Fastlane lifecycle, running lanes locally
- **Overview**: `README.md` - Features, download links, contribution guidelines

## Quick Reference

**Sites**: CLI runs WordPress with native PHP (`apps/cli/php-server-child.ts`), Blueprints opened with `openBlueprint()` and checked with `validateBlueprint()` from `@studio/blueprints`, applied via `blueprints.phar`
**Sync**: Studio sign-in through the WordPress.com provider (`packages/providers/wpcom/`), pull/push WordPress.com sites through the CLI `push`/`pull` commands
**Security**: Renderer sandboxed, IPC validation, strict CSP, no Node integration, self-signed HTTPS certs

---

Repo: https://github.com/Automattic/studio | GPLv2+
