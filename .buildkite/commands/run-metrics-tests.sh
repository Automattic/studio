#!/usr/bin/env bash
set -euo pipefail
# TEMPORARY probe: real memory per process on a Mac. Never merge.
bash .buildkite/commands/install-node-dependencies.sh
export IS_DEV_BUILD=true SKIP_WORKER_THREAD_BUILD=true ARTIFACTS_PATH=${PWD}/tools/metrics/artifacts
npm run package
npx playwright test --config=./tools/metrics/playwright.metrics.config.ts tests/memory.test --retries=0
