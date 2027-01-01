#!/usr/bin/env bash

set -eu

# Determines if a CI job should be skipped based on the changed files.
# `shared-pipeline-vars` runs it on the upload agent for each job type and exports the result as SKIP_<JOB TYPE>,
# which `pipeline.yml` uses as the `skip:` of matching steps, so skipped jobs never start.
#
# Usage:
#   should-skip-job.sh <job-type> [diff-base]
#
# Prints the reason to skip the job, or `false` to run it. Exits 0 either way, and 15 for invalid arguments.
# CI_FULL_BUILD=1 disables file-based skips.
# Any error while getting the changed files runs the job.
#
# Job types:
#   - validation: Skip if changes are limited to documentation, config, localization, and non-code files.
#                 Used for lint and unit tests. Agent skill changes always run it.
#   - cli-e2e: Same as validation, but also skips on renderer-only changes. The CLI e2e job
#              builds the CLI without the browser UI and never loads the renderer.
#   - e2e: Same as validation, but also skips on Studio Code agent-only changes.
#          The desktop E2E suite runs with AI features off, so it never runs agent code.
#   - metrics: Same as validation, but also skips on test-only and agent-only changes.
#              Since metrics measure app performance, test file changes don't affect them,
#              and the metrics suites never run agent code.
#   - fastlane: Inverse of the others — only runs when fastlane/ or Ruby setup files change.
#               Used for the standalone tests in fastlane/test/. App-only PRs skip it.
#   - ssh-e2e: Like fastlane, runs only when the SSH sites code, the CLI's push and pull, the agent's
#              browser runtime or the job's own files change.

# Files that don't affect code quality, tests, or builds
# These are documentation, configuration, and metadata files
COMMON_NON_CODE_PATTERNS=(
  # Documentation
  "*.md"
  "*.txt"
  "docs/**"
  "CODE-OF-CONDUCT.md"
  "SECURITY.md"
  "LICENSE*"

  # Editor and IDE config
  ".editorconfig"
  ".vscode/**"

  # Git config
  ".gitignore"
  ".gitattributes"

  # GitHub-specific (workflows, templates, dependabot)
  ".github/**"

  # Ruby/Fastlane - only affects CI distribution, not app code
  "fastlane/**"
  "Gemfile"
  "Gemfile.lock"
  ".ruby-version"
  ".bundle/**"

  # Release pipelines don't run the test jobs. The PR pipeline, its shared
  # variables and the scripts in .buildkite/commands do, so changes to them
  # run every check.
  ".buildkite/release-pipelines/**"
  ".buildkite/release-build-and-distribute.yml"

  # Installer assets and configuration
  "installers/**"
  "apps/studio/assets/appx/**"

  # Claude AI configuration
  ".claude/**"
  "CLAUDE.md"
)

# Localization files - changes here don't affect runtime behavior or performance
LOCALIZATION_PATTERNS=(
  "packages/common/translations/**"
)

# Test files - changes here don't affect app performance (for metrics)
TEST_PATTERNS=(
  "apps/studio/e2e/**"
  "apps/studio/src/tests/**"
  "apps/studio/src/**/*.test.ts"
  "apps/studio/src/**/*.test.tsx"
  "apps/cli/**/*.test.ts"
  "packages/common/**/*.test.ts"
  "metrics/**"
)

# Studio Code agent files - the agent's runtime, tools, skills, and eval runner - and the
# browser app's backend. Lint, unit tests and CLI E2E still run on these; the desktop E2E and
# metrics suites never start an agent turn or load the browser app.
AGENT_PATTERNS=(
  "apps/live/**"
  "apps/cli/ai/**"
  "packages/agent/node/runtime/**"
  "packages/agent/core/**"
  "packages/agent/browser/**"
  "apps/cli/commands/ai/**"
  "scripts/eval/**"
)

# Agent skills: the agent bundles their Markdown, and the unit tests compare them
# with the wp-studio plugin's copies. Validation runs for them, even though
# COMMON_NON_CODE_PATTERNS matches their Markdown.
SKILL_PATTERNS=(
  "packages/agent/core/skills/**"
  "plugins/wp-studio/skills/**"
)

# Fastlane / Ruby setup files - changes here affect the standalone fastlane
# helper tests. Anything that the test runner reads (Fastfile, lib/, test/),
# that defines the Ruby environment, or that implements this CI job's runner /
# skip logic belongs here.
FASTLANE_PATTERNS=(
  "fastlane/**"
  "Gemfile"
  "Gemfile.lock"
  ".ruby-version"
  ".bundle/**"
  ".buildkite/pipeline.yml"
  ".buildkite/shared-pipeline-vars"
  ".buildkite/commands/run-fastlane-tests.sh"
  ".buildkite/commands/should-skip-job.sh"
)

# What the SSH e2e tests exercise, and the job's own files.
SSH_E2E_PATTERNS=(
  "packages/providers/ssh/**"
  "apps/cli/commands/push*"
  "apps/cli/commands/pull*"
  "packages/agent/browser/**"
  "apps/cli/commands/tests/ssh.e2e.test.ts"
  ".buildkite/pipeline.yml"
  ".buildkite/shared-pipeline-vars"
  ".buildkite/commands/run-ssh-e2e-tests.sh"
  ".buildkite/commands/should-skip-job.sh"
)

run_job() { echo false; exit 0; }
# Buildkite rejects the whole pipeline upload if a `skip:` reason is longer than 70 characters.
skip_job() { echo "${1:0:70}"; exit 0; }

if [[ $# -gt 2 || ! "${1:-}" =~ ^(validation|cli-e2e|e2e|metrics|fastlane|ssh-e2e)$ ]]; then
  echo "Usage: should-skip-job.sh <validation|cli-e2e|e2e|metrics|fastlane|ssh-e2e>" >&2
  exit 15
fi

[[ -n ${2:-} ]] || run_job

case "$1" in
  "validation"|"cli-e2e")
    relevant=$(check_changed_files --base "$2" --stdout --any-match "${SKILL_PATTERNS[@]}") || run_job
    [[ "$relevant" == false ]] || run_job
    PATTERNS=("${COMMON_NON_CODE_PATTERNS[@]}" "${LOCALIZATION_PATTERNS[@]}")
    if [[ "$1" == cli-e2e ]]; then
      PATTERNS+=("apps/ui/src/**")
    fi
    if check_changed_files --base "$2" --all-match "${PATTERNS[@]}"; then
      if [[ "$1" == cli-e2e ]]; then
        skip_job "Only renderer, docs, config or localization files changed"
      fi
      skip_job "Only docs, config or localization files changed"
    fi
    ;;

  "e2e")
    # Skip desktop e2e if ALL changes are in non-code files, localization, OR agent files.
    PATTERNS=("${COMMON_NON_CODE_PATTERNS[@]}" "${LOCALIZATION_PATTERNS[@]}" "${AGENT_PATTERNS[@]}")
    if check_changed_files --base "$2" --all-match "${PATTERNS[@]}"; then
      skip_job "Only docs, config, localization or agent files changed"
    fi
    ;;

  "metrics")
    # Skip metrics if ALL changes are in non-code files, localization, test files, OR agent files.
    # Neither test nor agent file changes affect what the metrics suites measure.
    PATTERNS=("${COMMON_NON_CODE_PATTERNS[@]}" "${LOCALIZATION_PATTERNS[@]}" "${TEST_PATTERNS[@]}" "${AGENT_PATTERNS[@]}")
    if check_changed_files --base "$2" --all-match "${PATTERNS[@]}"; then
      skip_job "Only docs, config, localization, test or agent files changed"
    fi
    ;;

  "fastlane")
    # Run only if at least one changed file is fastlane/ or Ruby-setup-related.
    # Other job types treat fastlane changes as non-code; this one is the inverse.
    # An empty or failed diff must run the tests too, not look like "no fastlane files changed".
    check_changed_files --base "$2" || run_job
    relevant=$(check_changed_files --base "$2" --stdout --any-match "${FASTLANE_PATTERNS[@]}") || run_job
    if [[ "$relevant" == false ]]; then
      skip_job "No fastlane or Ruby setup files changed"
    fi
    ;;

  "ssh-e2e")
    check_changed_files --base "$2" || run_job
    relevant=$(check_changed_files --base "$2" --stdout --any-match "${SSH_E2E_PATTERNS[@]}") || run_job
    if [[ "$relevant" == false ]]; then
      skip_job "No SSH sites files changed"
    fi
    ;;

esac

run_job
