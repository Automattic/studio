# studio-bench

Benchmarks WordPress Studio's agent against other coding agents (Claude Code, Codex CLI, Antigravity CLI) on the same tasks, and WordPress Studio against itself across versions, models and effort levels. Every trial runs in its own Modal sandbox.

It borrows its shape from [Harbor](https://github.com/laude-institute/harbor): a **task** is a folder with an instruction; an **agent** runs it with a **model**; a **job** is a set of **trials**, one per combination and attempt.

## One variable at a time

A trial has four variables: the **harness**, the **model**, the **effort** and the **WordPress Studio version**. A job compares one of them and holds the others fixed. Most jobs compare harnesses on the same model (WordPress Studio vs Claude Code on Opus). Some compare models on the same harness (Opus vs Sol, both on WordPress Studio, or both on a CLI with the MCP). Reports and the viewer only ever put trials side by side when they differ in that one variable.

A harness is how a model runs, and it names the agent for that model, so picking models never multiplies with picking agents:

- `studio`: WordPress Studio, any model.
- `cli`: the model's own CLI. That's Claude Code for Anthropic models, Codex for OpenAI and Antigravity for Google.
- `cli+mcp`: that same CLI with the WordPress Studio MCP server.

Opus with `studio,cli` is 2 trials per task: WordPress Studio and Claude Code. Comparing models on `cli+mcp` runs each model in its own CLI with the MCP, so what stays fixed is "its own CLI with the MCP".

## Setup

```sh
npm install                              # from the repo root, once
pip install modal && modal token new     # pick the wp-studio workspace
```

Everyone with the repo runs it from the repo root with `npm run bench`; anything after `--` goes to the tool. In the examples below, `studio-bench …` means `npm run bench -- …` (or `npx studio-bench …`). To type `studio-bench` from any folder, run `npm link` once in `tools/harness-bench`.

Modal sign-in:

- **On your computer**, the bench uses your own Modal profile from `~/.modal.toml` (`MODAL_PROFILE`, else the active one). It must belong to the `wp-studio` workspace (`modal.workspace` in `bench.config.json`); the bench refuses another one.
- **In CI**, set `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` to a wp-studio service token. They win over any profile.

The API keys live in the Modal secret `studio-benchmark` in wp-studio (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`). Someone with the keys creates it once:

```sh
modal secret create studio-benchmark ANTHROPIC_API_KEY=… OPENAI_API_KEY=… GEMINI_API_KEY=…
```

`studio-bench doctor` checks the sign-in, the workspace and the secret.

## Use

```sh
npm run bench                 # the menu: plan a job, see results, add a task
npm run bench -- run          # the picker
npm run bench -- run -t cafe,restaurant -m opus,sol -H studio,cli -c harness --dry-run
npm run bench -- run -t cafe -m opus,sol,neon -H studio -c model -s trunk,v2.7.1 -k 3
npm run bench -- models --all     # every model -m takes, with list prices
```

The picker shows a running count of trials, the model and Modal cost, and the time, as you pick. Models lists the presets from `bench.config.json`; **More models…** searches every reasoning model in the catalog WordPress Studio's providers use (pi's model list), with its list price. Before anything starts, the plan prints as a matrix (a row per model, a column per harness, and per effort or version when there are several, each cell the agent and its number of trials) and asks to confirm. `--dry-run` prints it and stops; `--json` with it gives the plan as JSON.

**From an agent:** ask your coding agent to run a benchmark. The `studio-bench` skill (`.agents/skills/studio-bench/SKILL.md`) has it run `--dry-run`, show you the matrix and the cost, and start the job with `--yes` only after you say yes.

WordPress Studio versions: `trunk`, a release tag (`v2.7.1`), a pull request (`#6812`), a commit, or `local` (your checkout's `HEAD`, which must be pushed: Modal builds WordPress Studio from GitHub). Each commit is built once into a Modal image and reused.

A job runs detached on Modal: an orchestrator sandbox starts the trials (with per-model limits, `maxParallelByModel`) and writes to the `studio-bench-jobs` volume, so your computer can sleep. Then:

```sh
studio-bench jobs --remote          # jobs on Modal
studio-bench results                # fetch what's new on Modal, open the latest job
studio-bench results --pick         # pick another job from a list
studio-bench report --compare harness --baseline studio   # tables for the latest job
studio-bench view                   # side-by-side HTML: screenshots, desktop and phone, and metrics
```

## Tasks

`tasks/<id>/instruction.md` is the prompt; `tasks/<id>/task.toml` holds the title, site kind, tags and the time limit. `studio-bench tasks add` writes a new one to `~/.studio-bench/tasks/` (yours only), or with `--shared` to `tasks/` here, for a pull request.

## Results

Jobs go to `~/.studio-bench/jobs/` (`STUDIO_BENCH_HOME` moves it):

```
<job>/config.json            what was planned: trials, models, versions
<job>/result.json            counts, cost and the comparison medians
<job>/summary.md             the comparison tables
<job>/results.jsonl          one trial per line
<job>/trials/<trial>/result.json       the trial (schema/trial-result.schema.json)
<job>/trials/<trial>/eval-result.json  WordPress Studio's eval runner output: transcript, tool calls, outcome
<job>/trials/<trial>/screenshots/      every page, desktop and phone
<job>/trials/<trial>/sites/            the sites (with --sites)
```

A trial id names its variables: `cafe-opus-claude-code-mcp-medium-trunk-1`. Each trial records time, tokens, cost at list price, model requests, tool calls, block validity and classic HTML share, images, and site metrics (Lighthouse, LCP, CLS, TBT, page weight, custom CSS and JS, TTFB, load on Slow 4G). A trial fails when the agent ran another model than asked, or another effort (WordPress Studio versions before effort reached the eval runner run at medium).

`studio-bench jobs import <results.jsonl>` brings in results of the earlier harness-bench.

## How a trial runs

The CLIs run through WordPress Studio's eval runner (`apps/cli/ai/eval-runner.ts`, harness `claude-code`), with a shim in `bin/` standing in for Claude Code: it runs Claude Code, Codex or Antigravity and turns their output into Claude Code's stream. Every agent gets the same image model (`images` in `bench.config.json`); the CLIs through `bin/image-mcp.mjs`. On the `cli+mcp` harness, the shims add the WordPress Studio MCP server.

## Tests

```sh
npm test -- tools/harness-bench
```
