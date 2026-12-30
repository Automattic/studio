#!/usr/bin/env bash
set -euo pipefail

# Pulls and pushes a site over SSH with the built CLI, against a server of the given kind (see
# packages/providers/ssh/tests/server/server.sh) set up in this container, next to the CLI.
KIND=${1:-bash}

echo '--- :package: Install deps'
# Linux runs inside a Docker container with the a8c-ci-toolkit mounted; its
# cache helpers need the AWS CLI, as in the Lint job.
apt-get -o Acquire::Retries=3 update
apt-get install -y --no-install-recommends awscli jq
bash .buildkite/commands/install-node-dependencies.sh

echo "--- :closed_lock_with_key: Start the SSH server: $KIND"
sh packages/providers/ssh/tests/server/server.sh install
key_dir=$(mktemp -d)
ssh-keygen -q -t ed25519 -N '' -f "$key_dir/key"
sh packages/providers/ssh/tests/server/server.sh start "$key_dir/key.pub" "$KIND"

echo '--- :node: Build CLI'
npm run cli:build

echo '--- :wordpress: Seed server files'
node apps/cli/dist/cli/main.mjs site list

echo '--- :vitest: Run SSH E2E Tests'
STUDIO_SSH_E2E_KEY="$key_dir/key" npm test -- --project cli --tagsFilter='e2e' \
  --reporter=default --reporter=json --outputFile.json=test-results/ssh-e2e.json ssh.e2e
# The suite skips itself when its server or the built CLI is missing, which must fail this job.
jq -e '.numTotalTests > 0 and .numPassedTests == .numTotalTests' test-results/ssh-e2e.json > /dev/null \
  || { echo '^^^ +++ Some SSH E2E tests didn’t run' >&2; exit 1; }
