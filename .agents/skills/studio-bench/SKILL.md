---
name: studio-bench
description: Plan and start a harness benchmark job (WordPress Studio vs Claude Code, Codex or Antigravity, or models, effort levels or WordPress Studio versions against each other) on Modal with tools/harness-bench, then fetch and report its results. Use when asked to benchmark, compare harnesses, models, effort or Studio versions, or run studio-bench.
---

# Running studio-bench for someone

`studio-bench` runs paid trials on Modal, so the person must see what will run and say yes before you start it. Run everything from the repo root with `npm run bench -- <command>` (`npx studio-bench` works too). Full reference: `tools/harness-bench/README.md`.

## 1. Check the setup

`npm run bench -- doctor` must show a Modal sign-in in the `wp-studio` workspace and the `studio-benchmark` secret. If it doesn't, tell the person what is missing (`modal token new`, or `MODAL_PROFILE=wp-studio`) and stop. Never read, print or copy API keys or Modal tokens.

## 2. Turn the ask into one comparison

A job changes **one** variable and holds the rest fixed. Pick it with `-c`:

| The person wants                            | `-c`      | Pick                                                                                  |
| ------------------------------------------- | --------- | ------------------------------------------------------------------------------------- |
| WordPress Studio vs other agents on a model | `harness` | one or more `-m`, `-H studio,cli` (add `cli+mcp` for the CLI with the Studio MCP)     |
| a CLI with vs without the Studio MCP        | `harness` | `-H cli,cli+mcp`                                                                      |
| models against each other                   | `model`   | several `-m`, one `-H` (`studio`, or `cli+mcp` for each model's own CLI with the MCP) |
| effort levels                               | `effort`  | one `-m`, one `-H`, several `-e`                                                      |
| WordPress Studio versions                   | `studio`  | `-H studio` (or `cli+mcp`), several `-s` (`trunk`, a tag, `#1234`, a commit)          |

A harness names the agent per model: `cli` is Claude Code for Anthropic models, Codex for OpenAI, Antigravity for Google. `npm run bench -- models --all` lists every model `-m` takes; the presets are `opus`, `sol` and `neon`. `npm run bench -- tasks` lists the tasks (`-t`). Ask only when the ask leaves the variable or the models open.

## 3. Show the matrix, then ask

```sh
npm run bench -- run -t cafe -m opus,sol -H studio,cli -c harness --dry-run
```

Show the person the printed matrix (a row per model, a column per harness, each cell the agent and its trials), any "Left out" lines and the cost and time estimate, as they are. `--json` with `--dry-run` gives the same plan as JSON if you need to read it. Ask: "Start these N trials on Modal for about $X?" Start nothing without a clear yes in the person's own words. An earlier yes to another plan doesn't count.

## 4. Start it

Run the same command with `--yes` in place of `--dry-run`. The job runs detached on Modal; note the job id it prints.

## 5. Results

`npm run bench -- results` fetches what's new on Modal and opens the latest job (`--pick` for another one, `--no-open` to skip the browser). `npm run bench -- report` prints the comparison tables of the latest job, and `npm run bench -- view` writes the side-by-side page with screenshots; both fetch from Modal first. Report the outcome in a few lines: trials OK, cost, and the biggest differences.
