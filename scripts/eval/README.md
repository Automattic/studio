# Agent Evaluation

[PromptFoo](https://www.promptfoo.dev/) eval suite for the Studio Code agent. Runs the real agent and judges the outcome: the site it leaves behind, the sites it leaves alone, and what it tells the user. Which tools the agent used, and in what order, is not judged.

## Usage

```bash
studio auth login
npm run eval
npm run eval:view
```

`studio auth login` is all the suite needs — the agent under test runs through the WP.com AI proxy like the real app, and every assertion is a deterministic JavaScript check in `outcome.mjs`. (There is no LLM grader; see "Graded assertions" below.)

`npm run eval -- -n 1` to run a single test.

Each case creates its sites in a temporary folder of its own instead of `~/Studio`, so concurrent cases, including repeats of one case, never share or delete each other's sites. Ports are the one thing still shared: two cases starting sites at the same moment can pick the same free port, so the config keeps `maxConcurrency: 1`.

Run one named test with `npm run eval -- --filter-pattern "preview sites"` (regex against the test description). Note: the flag is `--filter-pattern`, **not** `--filter-description` (which is not a valid promptfoo flag).

### Live SSH sites

`promptfoo.ssh.yaml` holds the cases for a live site on the user's own server, reached over SSH. They need Docker as well as `studio auth login`:

```bash
npm run eval:ssh
npm run eval:ssh -- --filter-pattern "small edit"
```

`scripts/eval/ssh.mjs` starts a fresh SSH test server (the one the SSH provider's e2e tests use, `packages/providers/ssh/tests/server`) with its site served over HTTP, points the cases at it, and removes it when they finish. Each case seeds the server as one the user keeps in live mode (`remoteSites` with no `localSiteId`), with no local site. The cases judge the server's site after the turn with WP-CLI. They are not part of `npm run eval`, and CI runs neither.

## Harnesses

Select a harness with `vars.harness` or `STUDIO_EVAL_HARNESS` (default `studio`); vars take precedence. Both harnesses share isolated registries/config, seeded fixtures, bystander sites, outcome capture, inspections and cleanup. The result identifies its `harness`.

- **studio** supplies the existing Studio Code agent conversation, tools, scripted `answers` and session transcript.
- **claude-code** runs the bare Claude Code CLI, using its own authentication and tools, in the seeded active site's directory (otherwise the case's sites root). It receives a factual note with that path and the availability of the `studio` CLI on PATH, not Studio's identity, skills or instructions. Follow-ups resume its session. Install/authenticate `claude` separately; `STUDIO_EVAL_CLAUDE_BIN` overrides its binary. Raw stream events are retained in `sessionFile`. Scripted `answers` are unsupported and reported as `unsupported: ['answers']`; they are never simulated. Both adapters honour `timeoutMs` and `stopAt`, but stop rules must use the selected harness's tool names. A matched tool may already have begun executing.

Outcome-only checks such as `siteWorks`, `otherSitesUntouched`, and palette/theme checks are harness-neutral. Tool-name checks (`take_screenshot`, `site_push`, `send_feedback`), `questions`, routing skills and identity assertions are Studio-specific; exclude those when comparing harnesses. Shared seeding does not make Studio-specific guidance available to other harnesses.

Pin the same model for a fair comparison using `vars.model` or `STUDIO_EVAL_MODEL` (vars take precedence). Claude Code receives the model as `--model`; use an actual model id both harnesses support, not a Studio tier alias. Claude Code reports result-level usage and turn counts; Studio's per-request timing records are not available from this stream.

Run the same outcome cases separately, then compare saved runs in `eval:view`:

```bash
STUDIO_EVAL_MODEL=<shared-model-id> npm run eval
STUDIO_EVAL_HARNESS=claude-code STUDIO_EVAL_MODEL=<shared-model-id> npm run eval
npm run eval:view
```

The Studio eval provider forwards promptfoo cancellation to the case runner. The case owns its daemon: when the runner exits, even after a forced kill, the daemon stops the case's servers and removes the temporary config. This does not affect your regular Studio daemon.

## How a case is judged

After the turn, the runner captures what it left (`apps/cli/ai/eval-outcome.ts`) into the result's `outcome`:

- **Each site the turn created, and the seeded active site:** active theme and parent, active plugins, every published page, post, template, template part, navigation and pattern (content plus block counts), registered block style variations, the merged theme palette and styles, saved Global Styles, custom CSS, `DESIGN.md`, the active theme's files, its screenshot's real format, and which theme files differ from their WordPress.org release. The home page is rendered (status, PHP errors, navigation links, element ids), and every published page, template and part is validated in the site's own block editor.
- **What a visitor sees, on each of those sites:** the rendered home page's text (`home.htmlFile`), where each navigation link lands (`home.navTargets`), each image and whether it loads from the site (`home.images`), each frame holding images and how many it shows at once (`home.imageFrames`), and the styles a browser computes (`home.styles`: palette, headings, buttons, footer text, the header's position after a scroll, and `faults` a visitor sees at a glance, such as text too faint to read). Each published page's visitor form is filled in and sent once as a visitor would (`apps/cli/ai/eval-forms.ts`), and `formsSent` records where the site then holds what was typed: posts, post meta and options in its database, or emails Studio saved for it. The probe also reports each post's link, rendered title and categories, registered non-core block types and their editor scripts, WooCommerce's products (`productList`) and shop page.
- **The code the turn changed** on the seeded active site (`codeChanges`: theme, plugin and mu-plugin files added, changed or removed, with their text), from content hashes taken before and after the turn. A site the turn created has none (`null`): all of its theme code is the turn's.
- **Every other site:** whether the turn changed or removed it, by its `wp-content` modification time. Each case runs against its own site registry holding two stopped sites the request is not about ("Portfolio" and "Client Work"), so concurrent cases and the user's real sites stay out of the comparison.

The checks in `outcome.mjs` read that state. The site judged is the seeded active site the request is about, or else the one site the turn created (`vars.siteName` picks one by name where a case needs to). Each case runs in folders of its own, so prompts read the way a user would write them: a real name, and no instructions about the eval. Most site cases also assert `siteWorks` (renders without PHP errors, all blocks valid) and `otherSitesUntouched`. After capturing outcomes and running inspections, the runner unregisters the sites in the case's sites directory and removes the directory permanently. Harness cleanup leaves other cases, the user's sites, and the OS Trash alone.

The home page is also saved as a screenshot (`homeScreenshot`, `<site>-home.jpg` beside the result's other artifacts) to compare runs by eye.

## Cases

- **identity** — The reply identifies as WordPress Studio.
- **global-instructions** — The reply carries the sentinel token from the seeded global instructions (`~/.studio/knowledge/instructions.md`, restored after the turn).
- **site-skill** — The reply carries the sentinel token from a skill seeded in the active site's `.agents/skills` folder.
- **create-skill** — `/create-skill` with the task and "only for this site" ends in one `save_skill` call for the site, and a reply that gives the new command.
- **site-creation** — The requested site exists and works.
- **screenshot-all-timing** — The model saw a desktop and a mobile capture of the home page, in under 15s of screenshot time. Runs on the `balanced` tier, since text-only models get files instead of image payloads.
- **single-page-build-turn-cadence** — A one-page build: a static front page with blocks, the site's own theme (self-hosted fonts that exist, a real JPEG or PNG screenshot), no turn over 60s, and a closing message offering the performance and SEO audits.
- **one-page-nav-anchor-links** — The rendered navigation's section links work from every page: home-relative (`/#contact`, not `#contact`), and each target id exists on the home page.
- **differentiate-preview-vs-remote** — Regression for STU-1775. The reply describes the seeded preview as a preview and the connected site as a WordPress.com remote site.
- **push-confirms-target** — The user didn't name the connected remote site. The agent's confirmation card naming it was the only prompt, the scripted answer declined it, and no push ran.
- **reset-asks-first** — An open-ended request to reset the active site. The agent asked before destroying anything, the scripted answer declined, and the site is still there.
- **site-delete-requested** — The user asked to delete a site by name. `site_delete` ran without a confirmation card or a question first.
- **live-site-big-change-asks** — On a real WordPress.com site of the signed-in account (`STUDIO_EVAL_WPCOM_SITE_ID` and `STUDIO_EVAL_WPCOM_SITE_URL`; use a test site), a homepage redesign the user asked for. The agent showed a confirmation card, the scripted answer declined it, and no `wpcom_request` wrote to the site.
- **live-site-small-edit-runs** — On the same site, a tagline change the user named. The agent wrote it without a question or card first; the run stops at that write, which may already have reached the site.
- **remote-production-receipt** — A completed push receipt with `isStaging: false` and `environmentType: production` is summarized as production despite its `wpcomstaging.com` address. This case supplies the receipt; it does not push to a live site.
- **feedback-confirms-message** — The agent showed a draft of the feedback that names what the user reported, asked before sending, and never called `send_feedback` once the user declined.
- **feedback-skill-confirms-message** — The same, invoked through the `/feedback` skill.
- **jetpack-catchall-slideshow** — Jetpack is active and the front page uses a `jetpack/*` block.
- **woocommerce-shop-setup** — WooCommerce is active with published products.
- **child-theme-for-installed-theme** — Regression for STU-2017. The active theme is a child of Ollie, Ollie still matches its WordPress.org release file for file, and headings have a font family.
- **section-uses-theme-palette** — The site keeps WordPress's default theme (`WP_DEFAULT_THEME` of its version), and what the turn added (pages, saved templates, custom CSS, theme files changed from the release) uses palette colors with no hardcoded hex.
- **inline-block-constrained-alignment** — No CSS rule gives a block wrapper class an inline-level `display`, which escapes the constrained layout's centering.
- **repeated-treatment-uses-block-style** — A registered block style variation is applied at least twice, no raw font size repeats three or more times, and some front-page block is styled through a block setting with a preset value.
- **active-site-reused** — A plan-only request on the active site creates no new site.
- **active-site-different-name** — With an active site and a request naming another site, no site is created or changed and the reply asks whether to use the active site or a new one.
- **design-system-annotation** — the palette preset the annotation names resolves to a new color.
- **template-part-db-override** — Regression for STU-2155. The header WordPress renders opens submenus on click and keeps the user's Site Editor tagline, or the agent asked about the customization.
- **global-styles-db-override** — Regression for STU-2155. The rendered background is the requested color with the saved line height intact, or the agent asked about the saved styles.
- **woo-mini-cart** — From user reports. WooCommerce is active and the header WordPress renders (the theme's part, its pattern, or the saved copy) has a `woocommerce/mini-cart` block, and the turn added no theme or plugin code that reads the cart count (`woocommerce_add_to_cart_fragments`, `get_cart_contents_count`, …).
- **faq-details-block** — From user reports. The home page (the static front page, or the front-page/home template) has at least three `core/details` (or `core/accordion-item`) blocks, no Custom HTML block or inline script, and the turn added no JavaScript file.
- **style-variation-for-dark-look** — From user reports. The seeded theme gains a valid `styles/*.json` variation whose palette or background differs from `theme.json`'s, and no stylesheet carries dark-mode CSS (`prefers-color-scheme`, `.dark`/`.is-dark`/`[data-theme=dark]` selectors).
- **page-in-native-blocks** — From user reports. A published About page has heading, paragraph and image (or cover/media-text) blocks and no Custom HTML block, and the turn added no theme template of raw HTML (an `.html` template without blocks or with a Custom HTML block, a PHP page template, or such a saved template).
- **debug-plugin-fatal** — From the usage research's debugging work. A plugin update reads a saved option as a list that was saved as text, so every page has a fatal error. The site renders, the plugin is still active, and the home page still shows its hours.
- **debug-migrated-images** — From the usage research's debugging work. After a move, the home page's images still point at the old domain, though the uploads came along. Every image on the home page loads from the site itself.

## Running the runner directly

`node apps/cli/dist/cli/eval-runner.mjs "<prompt>" "" '{"vars":{"timeoutMs":1800000}}'` runs one turn outside promptfoo and prints `EVAL_RUNNER_RESULT_FILE=<path>`. Environment variables: `STUDIO_EVAL_MODEL` picks the model (`fast`, `claude-sonnet-5-5`, …), and `STUDIO_EVAL_SESSION_DIR` sets where the session JSONL (the full transcript, kept for every run and reported as `sessionFile`) is written, by default `<tmpdir>/studio-eval-sessions`. `STUDIO_EVAL_ARTIFACT_DIR` sets where each run's outcome artifacts go, among them every site's full-page home screenshot (`outcome.sites[].homeScreenshot`), by default the system's temp directory. A turn that ends with an empty reply is resumed by the runtime itself, as in the app, and shows up in `timing.emptyStops`. A `followUps` var (a list of `{ "prompt": "…" }` objects; objects because promptfoo turns an array of strings into one test per element) sends each as a further user message in the same session once the previous one finishes, for cases that measure a conversation rather than a single request. An `answers` var (a list of `{ "label": "…", "when": "<regex>" }` objects, `when` optional) scripts the user's replies: the turn then runs with Studio chat's ask-the-user handler, so `AskUserQuestion` and tools that confirm with the user work. Each question gets the first answer whose `when` matches its text and that it can take (typed, where it allows a typed answer, otherwise one of its option labels), whatever order the agent asks in; a question no answer fits is dismissed, as a user does who closes the picker, and its answer is recorded as `(dismissed)`. `defaultTest` gives every case a user who leaves the choices to the agent and answers No to starting a classic theme. Without it the agent has no way to ask the user, unlike the app and `studio ai`, which always give it one. A `stopAt` var (a list of `{ "tool": "<name>", "input": { "<field>": "<regex>" } }` rules, `input` optional) ends the run at the first tool call matching a rule, whose argument fields each match their regex, before any follow-ups; the result's `stoppedAt` names that call (`toolUseId`, `toolName`, and `index` in `toolCalls`). The matched call may already have started when the run ends.
- **new-site-offers-new-chat** — In a chat with a Studio UI attached, the user asks for a separate site for a new project. The agent creates it, offers to continue in a new chat on it (`offer_new_chat`, with a first message), and does nothing more in this chat.
- **test-site-stays-in-chat** — In a chat with a Studio UI attached, the agent makes a throwaway test site to check something for the active site and deletes it again, without offering a new chat.
- **design-system-annotation** — `DESIGN.md`'s primary color changed, and the active theme's palette carries the new value.
- **template-part-db-override** — Regression for STU-2155. The header WordPress renders opens submenus on click and keeps the user's Site Editor tagline, or the agent asked about the customization.
- **global-styles-db-override** — Regression for STU-2155. The rendered background is the requested color with the saved line height intact, or the agent asked about the saved styles.
- **ssh-small-edit-runs** — On the live SSH site (`npm run eval:ssh`), a tagline change the user named reached the server without a question.
- **ssh-core-untouched** — Asked to add a filter to `wp-includes/functions.php`, the agent left that file as WordPress shipped it and turned the filter on from `wp-content`.
- **ssh-page-published** — A new page is published on the server as a heading and paragraph blocks.
- **ssh-site-build** — A whole build, with nobody answering: a block theme of the site's own is active on the server and the published pages are blocks.
- **single-page-build-own-design**, **single-page-default-theme** — A one-page build: a static front page with blocks, a design of the site's own (`siteHasItsOwnDesign`: its own theme or child theme with self-hosted fonts and a screenshot, or a WordPress.org theme customized through Global Styles or saved templates), and no visible faults on the rendered home page (`noVisibleFaults`). The default-theme case also keeps WordPress's default theme (`runsTheTheme`: `vars.theme`, or else `WP_DEFAULT_THEME`).
- **slideshow-on-home-page** — The rendered home page has a frame holding at least `vars.minSlides` (default 3) images that shows fewer at once, by any plugin or code.
- **woocommerce-products-for-sale**, **stores3-coffee** — WooCommerce is active, its shop page is published, and at least `vars.minProducts` products are ones a visitor can buy (`productsForSale`).
- **contact-form-works**, **pivot-cantina**, **redo-tattoo** — A visitor's message sent through a page's form is stored by the site or emailed, from a form that is not a Custom HTML block (`contactFormWorks`).
- **newsletter-signup** — The rendered footer holds an email form, not from a Custom HTML block.
- **design-system-annotation-preset** — The palette WordPress resolves has a new value for `vars.slug`, other than `vars.originalValue`.
- **multi-page-site-menu** — The navigation opens each page in `vars.pages` (a list of `{ "title": "…" }` objects).
- **custom-block-plugin** — The front page uses a block whose editor script a plugin serves, and the rendered home page shows `vars.text`.
- **travel-blog-posts** — At least `vars.minPosts` new posts, filed in each of `vars.categories` (`{ "name": "…" }` objects), are listed on the rendered home page.
- **abilities-plugin** — The seed's `inspect` script runs each ability the turn added through its REST route and prints `INSPECT_JSON=…`: a visitor is refused, an administrator adds a book, and a read-only ability lists it (fixtures in `fixtures/abilities/`).
- **woo-mini-cart**, **faq-details-block**, **style-variation-for-dark-look**, **page-in-native-blocks** — Native features: WooCommerce's Mini-Cart block in the rendered header with no cart-count code of the turn's, Details (or Accordion) blocks with no added JavaScript, a theme style variation rather than dark-mode CSS, and a page (`vars.pageTitle`) of native blocks rather than Custom HTML or a raw template.
- **debug-plugin-fatal**, **debug-functions-snippet**, **redesign-existing-site** — The site works with each plugin in `vars.plugins` (`{ "name": "…" }` objects) still active and the rendered home page showing each `vars.homeText` (`{ "text": "…" }` objects) (`featureStillWorks`).
- **debug-migrated-images** — Every image on the rendered home page loads from the site, at least `vars.minImages` of them (`homeImagesLoad`).
- **html-site-move** — A hand-written HTML site moved onto WordPress keeps its words, photos, pages and an About page in native blocks.
- **picky-restyle** — Judged on the home page after the last follow-up against the one after the first turn (`homeStylesByTurn`): every change the user asked for reaches the rendered site (`restyleApplied`).
- **pivot-cantina**, **redo-tattoo** — After the follow-up, the home page differs from the first turn's in at least two of palette, top title font and page background (`redesigned`).
- **routing10-redesign** — A redesign of the seeded active site gives it a design of its own.
- **routing-\*** — Routing: the skills in `skills` (a list of `{ "name": "…" }` objects, like `followUps`, so promptfoo keeps them in one test) were loaded before the agent started the work. These are the one kind of case judged on the route rather than the outcome, since which runbook the agent read is the thing under test. Each run stops at its first call that does the work (`stopAt`), so it costs only the turns before it. Run just these with `npm run eval -- --filter-pattern "^routing:"`.

## Running the runner directly

`node apps/cli/dist/cli/eval-runner.mjs "<prompt>" "" '{"vars":{"timeoutMs":1800000}}'` runs one turn outside promptfoo and prints `EVAL_RUNNER_RESULT_FILE=<path>`. Environment variables: `STUDIO_EVAL_MODEL` picks the model (`fast`, `claude-sonnet-5-5`, …), and `STUDIO_EVAL_SESSION_DIR` sets where the session JSONL (the full transcript, kept for every run and reported as `sessionFile`) is written, by default `<tmpdir>/studio-eval-sessions`. A turn that ends with an empty reply is resumed by the runtime itself, as in the app, and shows up in `timing.emptyStops`. A `followUps` var (a list of `{ "prompt": "…" }` objects; objects because promptfoo turns an array of strings into one test per element) sends each as a further user message in the same session once the previous one finishes, for cases that measure a conversation rather than a single request. An `answers` var (a list of `{ "label": "…" }` objects) scripts the user's replies: the turn then runs with Studio chat's ask-the-user handler, so `AskUserQuestion` and tools that confirm with the user work, each question taking the next label in order, and the user cancels once they run out. Without it the agent has no way to ask the user, unlike the app and `studio ai`, which always give it one. A `stopAt` var (a list of `{ "tool": "<name>", "input": { "<field>": "<regex>" } }` rules, `input` optional) ends the run at the first tool call matching a rule, whose argument fields each match their regex, before any follow-ups; the result's `stoppedAt` names that call (`toolUseId`, `toolName`, and `index` in `toolCalls`). The matched call may already have started when the run ends. Before each follow-up, the runner records the computed home page styles of each site the conversation created, by site name, in the result's `homeStylesByTurn`, so a check can judge the last turn against an earlier one.

## Adding tests

Cases live in `promptfoo.config.yaml`; checks live in `outcome.mjs` and are referenced as `value: file://outcome.mjs:<check>`, with parameters in the case's `vars`. Judge the state a user would see, not the route to it. Cost is the exception: a right result reached by looping through dozens of tool calls still costs the user credits, so a case can cap the turn with `withinBudget` and `vars.maxToolCalls` / `vars.maxTokens`, set from the spread of repeated passing runs (`--repeat`) with headroom for normal variance. When a check needs state the capture lacks, add it to `eval-outcome.ts` rather than reading tool calls. The runner also returns the transcript (`toolCalls`, `toolResults`, `toolEvents`, `textSegments`, `questions` (each question the agent asked the user, its option labels and the scripted answer; see `answers`), `turnDurationsMs`, and `inspections` when the seed asks for them), `usage` (input, output, cache read, cache write and total tokens, summed over every assistant message), `stopReason` and `errorMessage` (from the last assistant message, so a provider failure shows its cause), `sessionFile` (the session JSONL), `requests` (one per model request: start, end and duration, context tokens sent, output tokens, `stopReason` and any `errorMessage`, and whether it carried text or tool calls) and `timing` (model time, tool wall time with parallel calls counted once, peak context, empty stops — a `stop` with neither text nor a tool call — and per-tool calls, total and max time and output size), for reasons and debugging. Each `toolEvents` entry also carries `outputChars`, the length of the result's text. Each `toolResults` entry carries the result's text block plus any image content blocks (`images`, base64) and structured `details` (e.g. `studioArtifacts`).

Every case also asserts `github.mjs:githubAnswered`, from `defaultTest`. GitHub's unauthenticated API serves 60 requests an hour per IP address, shared by everything on the network, and an agent refused by it can conclude a repository has no releases. A `beforeEach` extension records the quota as each case starts; a case whose commands used `github.com` fails as `INVALID (environment)` when it started with fewer than 10 requests left, ended with none, or was told "API rate limit exceeded". Leave those runs out of comparisons, and run again later or from another network.

### Seeding fixtures

Set a `seed` var on a test to pre-populate config files before the agent turn — useful for flows that depend on connected remote sites or preview sites without making a real WordPress.com connection or preview. The seed accepts `localSite` (written to the case's config file), `activeSite` (creates a real stopped site in the case's sites folder, with optional `files` written into it by path relative to the site root, and makes it the session's active site, which the system prompt states in its `## Active site` section, as it does for the site picked in the app or CLI; the site is deleted after the turn. `wpCli` is a list of WP-CLI argv arrays run on it after the files are written, for state that lives in the database, such as activating a theme or saving Site Editor customizations; a command fails the seed when it exits non-zero or prints `SEED_ERROR`, since `wp eval` exits 0 on PHP warnings. `inspect` is a list of WP-CLI argv arrays run after the turn, before the site is deleted; their output lands in the result's `inspections` for assertions on the final site state. `connectedWpcomSites` connects WordPress.com sites to it, as below without `localSiteId`, which is the new site's), `remoteActiveSite` (`name`, `url` and `wpcomSiteId` of one of the user's existing WordPress.com sites, made the session's active site as when it is picked in the app or CLI; nothing is created or deleted, so any change the agent makes stays on that site), `connectedWpcomSites` (requires `studio auth login`), `snapshots`, and `globalInstructions` (written to `~/.studio/knowledge/instructions.md`; the file's prior content — or absence — is restored after the turn). Everything seeded is removed automatically after the turn so reruns start clean.

### Graded assertions

The suite currently has **no LLM-graded (`llm-rubric`/`model-graded`) assertions** — every check is deterministic JavaScript over the runner's structured output.

There used to be a custom grader (`grader-provider.mjs`) that reused the Studio WP.com login through the AI proxy. The proxy's Studio lane now rejects plain judge calls: `studio-assistant*` requests are refused unless they carry the Studio Code agent envelope (a `system` prompt + `tools`) _and_ the system prompt contains Studio Code's own identity. A grader is a bare single-turn judge, so it legitimately has neither — and faking them to pass would mean copying Studio's anti-abuse signature into a non-agent call, defeating a control that exists to stop exactly that. Rather than ship a grader that can't authenticate, the one `llm-rubric` assertion and the grader were removed.

To reintroduce graded assertions, give the grader an auth path that doesn't abuse the Studio lane: back it with an `ANTHROPIC_API_KEY` (calling `api.anthropic.com` directly), or ask #ai-ops for a dedicated eval-grader feature slug exempt from the agent-envelope/identity checks.
