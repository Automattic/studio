# @studio/agent

The Studio Code agent: the model loop, its tools and skills, its system prompt, and the sessions it records. It runs in the CLI (`studio code`, the eval runner), and serves its tools to agent apps through `studio mcp`; the Desktop app and `studio ui` show it by forking the CLI.

```
protocol/   the contract between the agent and the apps that show it
core/       the agent: its tools, skills, prompt and guards, with no Node imports
node/       the runtime on a computer: pi's coding-agent runtime, local sites, sessions, run-manager
browser/    the runtime in a browser: pi's agent loop over a live site
```

The apps that show the agent import its **protocol**; the apps that run it import a runtime, **node** or **browser**. Each runtime gives the core its platform (`core/platform.ts`): how to hash, wait, open pages and reach a local site.

## protocol/

What both sides agree on: events (`agent-events`, `session-events`, `json-events`), session and entry types (`sessions/`), chat artifacts, files, images and attachments, a session's model and provider, slash commands, tool progress, visual annotations, and the inspector page script.

It is browser-safe: no Node APIs and nothing from `node/`. `apps/ui` imports this and nothing else from the package.

```ts
import { resolveSessionModel } from '@studio/agent/protocol/sessions/model';
```

## node/

### Running the agent

`createAgent( { host } )`, from `@studio/agent/node`, is how an app runs the agent:

```ts
import { createAgent } from '@studio/agent/node';

const agent = createAgent( { host } );

// A conversation turn: the prompt, the model's tool calls, its answer. `ai` is
// the provider's connection to the model (`@studio/providers/services`).
const session = await agent.sessions.create();
const turn = agent.runTurn( { session, prompt, ai, activeSite, onEvent, onAskUser } );
await turn.result; // turn.interrupt(), turn.hasTool( name )

// The tools alone, for an agent that runs them itself, such as one connected to
// `studio mcp`: `studio_instructions` first, which hands it the prompt and the
// skills, and results that carry the notes a conversation would add.
const tools = agent.tools( { imageGeneration, canAskUser, imageLink, picker } );
```

`createAgent` holds no state: sessions are files, and turns are independent. Two agents with different hosts can run in one process.

### The host

The host (`StudioAgentHost`, `core/host.ts`) is what the app running the agent provides. The agent never imports an app: what it needs from one comes through the host. Files and pages are not part of it: the agent reads and writes the sites' files and opens pages in Playwright's Chromium itself.

Every host provides:

- `sites`, `previews`, `sync`: the site operations its tools run. Site operations belong to the app; the CLI implements them with its own commands (`apps/cli/ai/host.ts`), so each operation has one implementation.
- `wpcom`: WordPress.com as the signed-in user: its token, its sites, and REST requests.
- `tracks`: where analytics events go.
- `sitesRoot`: the folder sites live in.

Some capabilities only some hosts have. Each is an optional member, and a host has the capability exactly when it provides the member:

- `ui`: an app shows the conversation. Tool results show in it as chat artifacts, and `refresh_browser` is offered.
- `imagesDirectory`: where the agent's images, such as screenshots, are kept; a temporary folder without it.
- `selectSite`: the conversation follows a site the agent creates.
- `imageGenerator`: image generation through a connected provider that offers it. `generate_images` and the imagery prompt sections are offered when it resolves to one.
- `sendFeedback`: `send_feedback` and the feedback skill.

There are no separate flags: a flag could say yes while the member is missing, or the other way round. Gate a tool, and any mention of it in the prompt, on the member itself (`if ( ! host.ui )` in `resolveStudioTools`), which also narrows its type for the code that calls it. A new capability is a new optional member here, documented with the tools it turns on.

### Tools

Each tool is a definition (`defineTool`): its name, description, schema, prompt snippet, annotations and handler. The handler gets the host from its context:

```ts
export const startSiteTool = defineTool(
	'site_start',
	'Starts a WordPress site by name or path.',
	{ nameOrPath: Type.String() },
	async ( args, { host, onProgress } ) => {
		const site = await host.sites.resolve( args.nameOrPath );
		await host.sites.start( site, onProgress );
		return textResult( `Site "${ site.name }" started at ${ site.url }` );
	},
	{ promptSnippet: 'Start a stopped site', annotations: LOCAL_CHANGE }
);
```

A definition runs once bound to a host: `agent.tools()` returns bound tools, and `bindTool( definition, host )` binds one an app defines itself, as `studio mcp` does for its WordPress library tools.

A tool, or a mention in the prompt, that only makes sense in some apps depends on what the host provides, such as `host.ui`, so it never reaches an app where it would do nothing. The prompt's tool list is generated from the registered tools' snippets, so only behavioral mentions elsewhere in the prompt need that care. Gate both the tool, in `resolveStudioTools` (`node/tools/index.ts`), and those mentions, in `buildSystemPrompt` (`core/system-prompt.ts`), and test both branches: present with the capability, absent without. The MCP server's host has no `ui`, so this covers it too.

Where guidance goes: the system prompt (`core/system-prompt.ts`) holds only what is always true for every bot; what only Studio's own agent needs, such as its working cadence, is in `core/studio-agent-instructions.ts`; procedures go in skills (`core/skills/`), whose descriptions say when to load them; facts about one tool go in its description.

Before adding text for the agent:

- **If code can do it or check it, write code.** Studio links menu items to their pages and validates blocks when they are saved, so no instruction has to ask for either. Keep text for judgment, such as design and what to ask the user.
- **Treat "never" and "must" as clues.** They often cover for something the code should handle. Fix that first, then remove the sentence.
- **Give facts when they matter.** Read them from the site and put them in the tool's result, rather than in a rule the agent has to remember.
- **Remove the text that code replaces in the same PR**, and show eval results for quality and cost.
- **Say what to do and when.** State each rule once, in one place.
- **Skills, tools and error messages work on their own.** Only workflow skills, such as `build-site`, tell the agent to load another.

### Controlling the app

The `ui_*` tools change the Studio app that shows the chat (`host.ui.control`), and its settings (`host.ui.settings`). They are behind the `agentUiControl` experimental feature.

A tool sends one `UiControlAction` (`protocol/ui-control.ts`) to the app, which runs it in `apps/ui/src/features/agent-control` and answers with what it did. The app changes its UI store with the actions its own controls dispatch, so the agent never opens a menu on the way. Settings don't go through the window: the tool saves them in the config file and the app reads them again.

Rules every action keeps:

- It never takes the user out of the chat on screen, and it changes only what is beside the chat that asks.
- When the app can't do it, it throws with the reason, so the agent never reports something that didn't happen.
- A setting that guards the agent or records the user's consent is in `UI_GUARDED_SETTINGS`, and the user approves each change.

Where the app has terminals for the chat's site (`host.ui.terminals`), `ui_tabs` also opens a terminal tab, and `ui_state` gives each terminal tab's `terminalId`, which the terminal tools take. Closing the tab ends its terminal.

To add one: add the action to `UiControlAction`, handle it in `use-agent-ui-control.ts`, offer it from the tool of its subject in `core/tools/ui-control.ts`, and name it in `apps/ui/src/features/commands/agent-coverage.test.ts`.

### Models

The runtime never picks a provider or reads credentials. The app asks the provider serving the chosen model for a connection (`ai.model` in `@studio/providers/services`) and passes it with each turn. The runtime streams through `node/models.ts`, which applies the connection's upstream model name and error rewrite, strips stale screenshots and cleans leaked tool-call markup, whichever provider serves the turn.

### Layout

```
core/
  host.ts         StudioAgentHost
  platform.ts     what a runtime provides: hashing, waiting, pages, local sites
  tools/          the tools that work on any site, local or live
  skills/         the skills' runbooks, bundled as text
  designer/       the design steps behind /work-of-art: openings and their brands, section paintings,
                  and the checks on the page made from them; models, images and a browser come
                  through the Capabilities they're given (capabilities.ts)
  system-prompt.ts, site-access.ts, pages.ts, page-jobs.ts, runtime-guards/
node/
  index.ts        the entry: createAgent, the host types, tool authoring, helpers the CLI shares
  agent.ts        createAgent
  tools/          the tools that need a computer: local sites, sync, previews
  runtime/        the pi coding-agent session, its file tools and compaction
  sessions/       session files and the sessions store
  pages.ts        pages in the shared Chromium, for screenshots, inspection, audits and block validation
  global-instructions.ts, run-manager.ts, local-media.ts, annotation-tracks.ts
browser/
  index.ts        the entry: createBrowserAgent, a turn over a live site with pi's agent loop
  file-tools.ts, edit-text.ts, compaction.ts, models.ts
```

### In a browser

`createBrowserAgent( { host } )`, from `@studio/agent/browser`, runs a turn in a page or a worker: the same prompt, skills and tools, over a live site the host opens (`host.openLiveSite`), with the entries of the chat passed in and each new one handed to `append`. It has no local sites and no shell. Pages open in a hosted browser: the tools' page work is a job (`core/page-jobs.ts`) the platform sends to wherever that browser is, as JSON.

The last line, and the sessions store, are for the apps that show the agent: the Desktop main process and `apps/local` read and write instructions and sessions, and fork the CLI to run turns. They import these modules by path (`@studio/agent/node/sessions/store`) rather than from the entry, so they never load the runtime. They and the entry are the package's exports.

## Boundaries

Enforced by lint (`eslint.config.mjs`):

- `apps/ui` imports only `@studio/agent/protocol/*`.
- `protocol/` uses no Node APIs, and imports nothing from `node/`.
- `core/` and `browser/` use no Node APIs.
- The package imports no app code (`cli/*`, `src/*`).
- Apps import the agent from `@studio/agent/node`, or one of the modules above by path.
- `@studio/common` never imports this package; this package builds on it.

## Tests

Tests sit next to their code. Tool and runtime tests run against `node/tests/fake-host.ts`, a host whose operations are spies that succeed with empty output, over the real file system; tests that open pages mock the shared browser.

```ts
const host = createFakeHost();
vi.mocked( host.sites.isRunning ).mockResolvedValue( false );
const result = await bindTool( scaffoldThemeTool, host ).rawHandler( args );
```

What the CLI host does with its commands is tested in `apps/cli/ai/tests/host.test.ts`.

Agent behavior, such as the prompt, tool descriptions and result shapes, is covered by the evals in `scripts/eval/`, which run the real agent through the CLI. Run the affected cases whenever you change it (see `AGENTS.md`).
