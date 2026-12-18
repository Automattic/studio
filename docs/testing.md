# Testing

WordPress Studio has several kinds of tests, from fast unit tests to suites that drive the packaged app or the real Studio Code agent. This page says what each covers, how to run it, what CI runs, and where a new test goes. Package-specific detail stays in the package READMEs linked below.

## Kinds of tests

| Kind                | Covers                                                                                                                                                                                    | Lives in                                                                                                   | Run locally                                                              | CI check              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------- |
| Unit                | Modules on their own, in Node or jsdom, with fakes or mocks for what they call                                                                                                            | `*.test.ts(x)` next to the code, in every Vitest project of [`vitest.config.ts`](../vitest.config.ts)      | `npm test -- <path>`                                                     | Unit Tests            |
| `apps/ui` behavior  | The real React app and providers over the in-memory fake connector: what the user sees, and the connector calls it makes                                                                  | `apps/ui/src/**/*.test.tsx`                                                                                | `npm test -- apps/ui/src/<path>`                                         | Unit Tests            |
| CLI e2e             | The built CLI in a child process against an isolated config: real sites, real PHP, real files on disk                                                                                     | `apps/cli/**/*.e2e.test.ts`, tagged `e2e`                                                                  | `npm test -- --project cli --tagsFilter='e2e' <file>`                    | CLI E2E Tests         |
| CLI terminal        | Interactive CLI flows as a user sees them: the built CLI in a pseudo-terminal, asserting on the rendered screen (prompts, spinners, pickers), against a local fake WordPress.com          | `apps/cli/**/*-interactive.e2e.test.ts` and `apps/cli/commands/auth/tests/login.e2e.test.ts`, tagged `e2e` | `npm test -- --project cli --tagsFilter='e2e' interactive.e2e login.e2e` | CLI E2E Tests         |
| SSH e2e             | The built CLI pulling and pushing a site on a real SSH server, and the agent changing it live, one kind of server per run (bash, zsh, a command-rewriting gateway, no tools, linked core) | `apps/cli/commands/tests/ssh.e2e.test.ts`, server in `packages/providers/ssh/tests/server/`                | See the header of `ssh.e2e.test.ts`                                      | SSH E2E Tests         |
| Desktop e2e         | The packaged Electron app driven by Playwright: critical flows across main process, CLI and UI                                                                                            | `apps/studio/e2e/`                                                                                         | `npm run e2e [-- <file>]`                                                | E2E Tests             |
| Agent evals         | The real Studio Code agent through the CLI, judged on the sites it leaves and its replies                                                                                                 | `scripts/eval/`                                                                                            | `npm run eval -- --filter-pattern "<case>"`                              | None                  |
| Performance metrics | Time, memory and app size of key flows in the packaged app                                                                                                                                | `tools/metrics/tests/`                                                                                     | `npm run test:metrics`                                                   | Performance Metrics   |
| fastlane helpers    | The release tooling's Ruby helpers                                                                                                                                                        | `fastlane/test/`                                                                                           | `ruby fastlane/test/<file>_test.rb`                                      | fastlane Helper Tests |

The Lint check runs `npm run lint`, `npm run knip` and `npm run typecheck`, then builds Studio Cloud's browser app (`npm -w @studio/ui run build:live`).

### Unit and `apps/ui` behavior tests

- `npm install` is the only prerequisite. `npm test -- <path>` runs the tests under a path, `--project <name>` one Vitest project (`ui`, `cli`, `agent`, `common`, `live`, …), and `npm run test:watch` reruns on change.
- Tests run in jsdom unless the project or the file (`@vitest-environment node`) picks Node.
- Plain `npm test` also runs the `e2e`-tagged tests once the CLI is built. CI leaves them out of Unit Tests with `--tagsFilter='!e2e'`; pass the same flag for the CI run.
- Package conventions: [`apps/ui`](../apps/ui/README.md#testing) (fake connector, queries by role), [`@studio/agent`](../packages/agent/README.md#tests) (fake host), [`@studio/providers`](../packages/providers/README.md#tests).

### CLI e2e

- Build the CLI, then run any command once so the bundled WordPress lands in `~/.studio/server-files`, which the harness copies sites from:

  ```bash
  npm run cli:build
  node apps/cli/dist/cli/main.mjs site list
  ```

- Run every suite the way CI does, one file at a time:

  ```bash
  npm test -- --project cli --tagsFilter='e2e' --no-file-parallelism .e2e.test.ts
  ```

- The harness, [`cli-e2e.ts`](../apps/cli/commands/site/tests/helpers/cli-e2e.ts), gives each test its own config directory, sites directory, daemon and ports, so tests never touch your sites. It shares `~/.studio/php-bin`, so the first run downloads PHP, and the Blueprint suites need the network.
- Suites skip themselves when the CLI isn't built. A run that reports skipped tests has not tested anything.
- Data-heavy import fixtures come from [`test-fixtures/`](../test-fixtures/readme.md).

### CLI terminal

The CLI e2e suite pipes the CLI's output, so it never draws a prompt or a spinner; these tests run it in a pseudo-terminal instead, with the same prerequisites as CLI e2e. They wait for a prompt until its question is on screen and the screen stops changing, so a spinner left over a prompt fails them. The browser never opens and WordPress.com is a local fake with one account and two sites (`terminal-stubs.mjs`), so they need no account. The harness is [`cli-terminal.ts`](../apps/cli/commands/site/tests/helpers/cli-terminal.ts).

### SSH e2e

On Debian, CI sets up the server with `server.sh` next to the CLI; elsewhere, run the server in Docker. The steps are in the header of `apps/cli/commands/tests/ssh.e2e.test.ts`. The suite skips itself without `STUDIO_SSH_E2E_KEY`, so the CI job fails when any test didn't run.

### Desktop e2e

- Package the app, then run Playwright. `npm run e2e` installs the Playwright browsers and downloads the [test fixtures](../test-fixtures/readme.md) on its own.

  ```bash
  npm run package
  npm run e2e
  npm run e2e -- sites.test.ts
  ```

- Each test session isolates the app's data, daemon and site ports. Failed tests retry once and keep a trace in `test-results/`.

### Agent evals

Run the affected cases whenever you change the agent's prompt, tools, result shapes or skills (see `AGENTS.md`). They need `studio auth login`, use AI credits and create real sites, so CI doesn't run them. Cases, harnesses and assertions: [`scripts/eval/README.md`](../scripts/eval/README.md).

### Harness benchmark

`tools/harness-bench` (`studio-bench`) runs WordPress Studio's agent and other coding agents on the same tasks in Modal sandboxes, comparing one variable at a time: harness, model, effort or WordPress Studio version. It costs AI credits and Modal time, so CI only runs its unit tests (`npm test -- tools/harness-bench`); jobs start from your computer (`npm run bench`) or the manual **Studio bench** workflow. Setup and use: [`tools/harness-bench/README.md`](../tools/harness-bench/README.md).

### Performance metrics

`npm run package`, then `npm run test:metrics`. To compare commits, and for what each metric measures: [`tools/metrics/README.md`](../tools/metrics/README.md).

## CI

Buildkite runs the checks in [`.buildkite/pipeline.yml`](../.buildkite/pipeline.yml). GitHub requires Lint, Unit Tests, E2E Tests and CLI E2E Tests before merge.

| Check                 | Platforms                           | When                                                                                                                           |
| --------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Lint                  | Linux                               | Every build, unless only docs, config or localization changed                                                                  |
| Gitleaks              | Linux                               | Every build, even when only docs, config or localization changed                                                               |
| Unit Tests            | macOS, Windows, Linux (4 shards)    | Same as Lint                                                                                                                   |
| CLI E2E Tests         | macOS, Windows, Linux               | Same as Lint, drafts included                                                                                                  |
| E2E Tests             | macOS arm64, Windows x64, Linux x64 | Ready PRs and trunk, unless only docs, config, localization or agent files changed                                             |
| SSH E2E Tests         | Linux, once per kind of server      | Only when the SSH sites code, the CLI's push and pull, the agent's browser runtime or the job's files change                   |
| Performance Metrics   | macOS                               | On trunk; on PRs to trunk when someone unblocks it. Skipped when only docs, config, localization, tests or agent files changed |
| fastlane Helper Tests | Linux                               | Only when `fastlane/` or the Ruby setup changes                                                                                |

- The path rules live in [`should-skip-job.sh`](../.buildkite/commands/should-skip-job.sh). PR builds compare the PR's diff and trunk builds the push. Tag, scheduled and manual builds, and builds with `STUDIO_CI_FULL_BUILD=1`, run everything. Changes to agent skills always run validation.
- A skipped check still reports its GitHub status, so required checks never hang.
- Draft PRs skip E2E Tests. Buildkite doesn't start a build when a draft is marked ready for review, so push a commit to run them (`git commit --allow-empty -m "Trigger CI"` if there is nothing new).

## Where a new test goes

- Test at the lowest level that shows the behavior, or the bug, from the user's side. A bug fix comes with a regression test.
- Prefer the fakes each layer offers (the `apps/ui` fake connector, the agent's fake host, `fake-ssh`) to `vi.mock` of app modules. Mock only platform APIs the test environment lacks.
- A CLI command's logic gets unit tests. What only shows across processes, the file system or PHP gets a CLI e2e test, tagged `e2e`, on the harness.
- A prompt, spinner or picker gets a CLI terminal test, which sees the screen a user sees.
- Desktop e2e is for critical flows, run on every platform: creating, previewing and managing a site, chatting, publishing, and settings that persist. Keep it small, and cover UI detail with `apps/ui` behavior tests.
- Changes to the agent's behavior get eval cases, not unit tests of the prompt's wording.
