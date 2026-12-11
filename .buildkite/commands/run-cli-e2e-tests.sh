#!/usr/bin/env bash
set -euo pipefail

PLATFORM=${1:-mac}

echo '--- :package: Install deps'
if [ "$PLATFORM" = "linux" ]; then
  # Linux runs inside a Docker container with the a8c-ci-toolkit mounted; its
  # cache helpers need the AWS CLI, as in the Lint job.
  apt-get -o Acquire::Retries=3 update
  apt-get install -y --no-install-recommends awscli jq
fi
bash .buildkite/commands/install-node-dependencies.sh

echo '--- :node: Build CLI'
npm run cli:build

echo '--- :wordpress: Seed server files'
# Any CLI invocation copies the bundled WordPress into
# ~/.studio/server-files/wordpress-versions/latest, which the e2e harness requires.
node apps/cli/dist/cli/main.mjs site list

echo '--- :vitest: Run CLI E2E Tests'
# Serialize the files: each spins up its own sandbox WordPress + daemon, and
# booting several at once starves the CI host, flaking `site start`.
# Each test's daemon logs record why a site process died; keep them only when a test fails.
export STUDIO_E2E_DAEMON_LOGS_DIR=test-results/daemon-logs
test_exit=0
if [ "$PLATFORM" = "mac" ]; then
  # Temporary: find what signals this job at the end of the test run.
  diag="$PWD/$STUDIO_E2E_DAEMON_LOGS_DIR/diag"
  mkdir -p "$diag"
  {
    echo "script pid $$ ppid $PPID"
    ps -o pid,ppid,pgid,sess,stat,command -p "$$,$PPID"
  } 2>&1 | tee "$diag/script.log"
  for signal in TERM INT QUIT HUP; do
    # shellcheck disable=SC2064
    trap "echo 'script: SIG$signal' | tee -a '$diag/script.log'" "$signal"
  done
  perl .buildkite/commands/diagnose-signals.pl canary group "$diag/canary-group.log" &
  perl .buildkite/commands/diagnose-signals.pl canary session "$diag/canary-session.log" 1 &
  perl .buildkite/commands/diagnose-signals.pl sampler "$diag" &
fi
npm test -- --project cli --tagsFilter='e2e' --no-file-parallelism .e2e.test.ts || test_exit=$?
if [ "$PLATFORM" = "mac" ]; then
  echo "npm test exit status: $test_exit" | tee -a "$diag/script.log"
  sleep 5
  touch "$diag/stop"
  echo '--- :mag: Signal diagnostics'
  head -40 "$diag/script.log" "$diag"/canary-*.log || true
  ls -lt ~/Library/Logs/DiagnosticReports 2>/dev/null | head -20 || true
  exit "$test_exit"
fi
if [ "$test_exit" -eq 0 ]; then
  rm -rf "$STUDIO_E2E_DAEMON_LOGS_DIR"
fi
exit "$test_exit"
