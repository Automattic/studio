# Release Process

Releases are managed through [ReleasesV2](https://releases.a8c.com/) and automated via Fastlane + Buildkite. Each step below has a corresponding button in the ReleasesV2 UI that triggers a Buildkite pipeline, which runs the appropriate Fastlane lane.

Builds are signed, notarized (macOS), and uploaded to the Apps CDN automatically. Once on the CDN, auto-update delivers the new version to users.

## Release Lifecycle

### 1. Code Freeze

**ReleasesV2 milestone**: Code Freeze | **Fastlane lane**: `code_freeze`

- Creates `release/<version>` branch from `trunk`
- Extracts translatable strings and commits them to the release branch (a wpcom cron imports them to GlotPress via a backmerge PR)
- Generates draft release notes from merged PRs and commits them to the release branch
- Creates a backmerge PR from the release branch into `trunk`

Then the release author has an agent translate the strings GlotPress is missing (`scripts/ai-translations/SKILL.md`), and merges its PR into the release branch before the first beta. See [Localization](localization.md#ai-translations-for-missing-strings-release-author).

### 2. Beta Releases

**ReleasesV2 milestone**: Beta Release | **Fastlane lane**: `new_beta_release`

- Downloads latest translations from GlotPress, merges in the AI translations of the strings GlotPress still misses, and commits them to the release branch
- Increments the beta number (e.g. beta1 → beta2)
- Triggers a build (the build tags the new version and uploads to CDN)
- Creates a backmerge PR from the release branch into `trunk`
- Repeat as needed for additional betas

### 3. Pre-Release

**ReleasesV2 milestone**: Pre-Release

- **Release notes**: Review and refine the draft release notes in `RELEASE-NOTES.txt` on the `release/<version>` branch (a draft is auto-generated during code freeze)
- **Smoke tests**: Verify betas on macOS and Windows

### 4. Finalize Release

**ReleasesV2 milestone**: Release | **Fastlane lane**: `finalize_release`

- Downloads latest translations from GlotPress (to capture any added during the beta period) and merges in the AI translations of the strings GlotPress still misses
- Removes beta suffix (sets version to `<version>`)
- Triggers the final release build, which uploads to the Apps CDN, creates a **draft** GitHub release with notes and download links, and notifies Slack

### 5. Publish Release

**Fastlane lane**: `publish_release`

- Publishes the draft GitHub release (which creates the corresponding GitHub tag too). That triggers `publish-plugins.yml`, which builds the plugins with the Studio CLI inside (`npm run cli:bundle:plugin`) and publishes them to [Automattic/studio-plugins](https://github.com/Automattic/studio-plugins), the marketplace agent apps install the Studio plugins from, as that repository's single commit. It also attaches `wp-studio-openai-<version>.zip`, the package for OpenAI's plugin directory, to the release, publishes the plugins for Anthropic's directory and Antigravity's marketplace to that repository's `claude-directory` and `antigravity` branches, and adds a commit to [Automattic/cursor-studio-plugin](https://github.com/Automattic/cursor-studio-plugin), the plugin for Cursor's marketplace.
- Creates a backmerge PR from `release/<version>` into `trunk`
- Deletes `release/<version>`

### 6. Post-Release (manual)

- Publish Windows build to the Microsoft Store
- Submit the plugin to OpenAI's plugin directory, which has no API for it. Someone with the Apps Management Write permission in Automattic's OpenAI organization opens WordPress Studio in the [plugins dashboard](https://platform.openai.com/plugins), selects **Upload plugin to make changes**, uploads `wp-studio-openai-<version>.zip` from the GitHub release, completes the attestations and submits it for review. Once OpenAI approves it, select **Publish plugin**. A plugin has one review at a time: if the previous version is still in review, cancel it and submit the new one
- Ask Cursor to index the new version of [the plugin in its marketplace](https://cursor.com/marketplace/wordpress/wp-studio): post the request in the `#ext-spacexsi` Slack channel, or email `marketplace-publishing@cursor.com`. Don't submit the plugin again, which creates a second listing. A listing doesn't follow its repository: Cursor reviews every update, and its [publisher terms](https://cursor.com/marketplace-publisher-terms) have the publisher request a re-index after each change. Until Cursor has done so, the listing installs the previous version, which keeps working, as it downloads the Studio CLI of its own release. Check that [Automattic/cursor-studio-plugin](https://github.com/Automattic/cursor-studio-plugin) has a commit for the release first
- Update Slack channel bookmark
- Notify team for changelog update
- Notify next Release Wrangler

## Hotfix Releases

**Fastlane lane**: `new_hotfix_release`

- Creates a `release/<version>` branch from the latest release tag (or existing release branch)
- Bumps the version number
- After committing fixes, use `finalize_release` and `publish_release` as normal

## Standalone wp-studio npm Release

The Studio CLI npm package (`wp-studio`) is normally published as part of the regular app release flow — `distribute_release_build` triggers it for betas (with the `next` dist-tag) and `publish_release` triggers it for stable releases (as `latest`).

To publish `wp-studio` to npm **without** running a full app release (e.g. a CLI-only patch), use the two-step flow below. Both `studio-app` and `wp-studio` are bumped to the same version so the desktop app keeps pinning the matching CLI exactly.

**Fastlane lanes**: `prepare_npm_release` → merge PR → `publish_npm_package`

1. **Prepare** — `prepare_npm_release [version:"1.X.Y"]`
    - When `version:` is omitted, defaults to `trunk`'s current version with the patch bumped by one (any `-betaN` suffix is stripped first). Pass `version:` explicitly to bump minor/major or to ship a beta.
    - Creates `npm-release/<version>` from `trunk`
    - Bumps `apps/studio/package.json` and `apps/cli/package.json` to `<version>`
    - Pushes the branch and opens a PR against `trunk`
2. **Review and merge** the PR like any other change.
3. **Publish** — `publish_npm_package [version:"1.X.Y"]`
    - When `version:` is omitted, defaults to `trunk`'s current `package.json` version — i.e. whatever the prepare PR set it to.
    - Locates the commit on `trunk` where both `apps/studio/package.json` and `apps/cli/package.json` declare `<version>`. Tagging that specific commit (not `trunk` HEAD) means unrelated PRs landing on `trunk` between the prep merge and the publish run are **not** included in the published artifact. The search walks history newest-to-oldest, so a later commit that bumped _past_ `<version>` (deleting its line) is correctly skipped in favor of the introduction commit. A half-applied prep PR (only one workspace bumped) leaves no commit where both match, so the lane errors out before tagging.
    - Tags the bump commit as `v<version>` and pushes the tag. Idempotent: if the tag already exists at the expected commit, the lane reuses it — so re-running after a failed workflow dispatch picks up where it left off rather than failing on a duplicate-tag error. If the tag exists at a different commit, the lane errors out for manual investigation.
    - Dispatches `publish-npm-package.yml` (publishes to npm with provenance via OIDC trusted publishing)
    - For `X.Y.Z-betaN` the package is published with `--tag next`; otherwise as `latest`
    - For `latest` releases, the same workflow then updates Studio's entry in the [MCP Registry](https://registry.modelcontextprotocol.io) from `apps/cli/server.json`
4. **Update the public changelog** at https://wordpress.studio/docs/changelog/. The CLI displays a nudge pointing to that page.

### Sanity-checking the npm release lanes locally

Run the lanes end-to-end with `DRY_RUN=true` to see the full plan with no remote side effects — read-only remote queries still happen (`git fetch`, `git ls-remote`) and local commits still happen so you can inspect the diff, but the branch push, the PR creation, the tag push, and the workflow dispatch are all skipped:

```sh
DRY_RUN=true bundle exec fastlane prepare_npm_release version:"1.8.99"
DRY_RUN=true bundle exec fastlane publish_npm_package  version:"1.8.99"
```

Pure helpers used across the release lanes live in `fastlane/lib/`:

- `studio_release_version.rb` — version-string helpers (`valid_version?`, `next_patch_version!`, `npm_dist_tag_for!`, `prerelease?`, `base_version`, `beta_number`).
- `studio_release_git.rb` — git lookups for the npm release lane (`package_json_version_at`, `remote_tag_commit_sha`, `find_npm_release_bump_commit!`).

Both have Minitest sanity checks that run without bundling fastlane. The git suite builds a fixture repo per test (requires `git` on `PATH`):

```sh
ruby fastlane/test/studio_release_version_test.rb
ruby fastlane/test/studio_release_git_test.rb
```

## Standalone Studio CLI Bundles (curl installer)

Alongside the desktop app, every Studio build also publishes the standalone Studio CLI bundles — the `.tgz` (gzipped tar) archives the `install.sh` / `install.ps1` curl installers download — to the Apps CDN under the **`WordPress.com Studio CLI`** product. This is part of the normal build/distribute flow, so it happens for nightly/dev, beta, and stable builds with no separate step to run:

- Each platform's build group builds its own bundle (`npm run cli:bundle <platform> <arch>`) on its own runner, producing `standalone-bundles/studio-cli-<platform>-<arch>.tgz` + a `.sha256` sidecar for all six platform/arch targets.
- `distribute_builds` uploads the bundles with the **same version, build type, and visibility as the app build**, so the CLI tracks the app exactly: External for nightly/beta, and Internal-then-flipped-public for stable (their CDN post IDs ride the draft GitHub release and are flipped to External by `publish_release`, just like the app builds).

### How the installers find a bundle

`install.sh` / `install.ps1` download straight from the Apps CDN's versionless **`latest`** alias (a `302` to the newest published bundle), so they need no redirect layer:

```
https://appscdn.wordpress.com/downloads/wordpress-com-studio-cli/<slug>/latest/full-install
```

`<slug>` is the CDN platform slug (`mac-silicon`, `mac-intel`, `windows-x64`, `windows-arm64`, `linux-x64`, `linux-arm64`). Two env vars adjust this:

- `STUDIO_CLI_VERSION` — install a specific version instead of `latest` (e.g. `v1.11.0`).
- `STUDIO_CLI_URL` — bypass the CDN entirely and fetch `studio-cli-<platform>-<arch>.tgz` from a base URL or local dir. Used for local testing and mirrors. Both paths rely on HTTPS for transport plus a staged-extraction guard — a corrupt or truncated download fails at `tar -xzf` before an existing install is touched. (The bundle's SHA-256 is still recorded as Apps CDN build metadata.)

The `install.sh` / `install.ps1` scripts live in wpcom (`wp-content/rest-api-plugins/endpoints/studio-app/installers/`) and are served from public-api at `wpcom/v2/studio-app/install.sh` / `install.ps1`, with `wordpress.studio/install.sh` / `install.ps1` as the branded short-URL redirect (STU-1928). They are no longer kept in this repo; the bundles come directly from the CDN.

To (re)publish CLI bundles without a full app release — e.g. backfilling — build them and run the standalone lane:

```sh
npm run cli:bundle -- darwin arm64   # repeat per platform/arch (each must be built on its own OS)
DRY_RUN=true bundle exec fastlane publish_studio_cli_binaries version:"v1.11.0"
```

Drop `DRY_RUN=true` to upload for real. The `version:` must match the app release's `v`-prefixed version so the bundles share its CDN path (it defaults to the current `package.json` version, `v`-prefixed). `visibility:` (default `external`) and `build_type:` (default `Production`) can be overridden.

## Docs Refresh

**Buildkite pipeline**: `.buildkite/docs-refresh.yml` | **Scripts**: `.buildkite/commands/run-docs-refresh.sh`, `publish-docs-refresh.sh`

Keeps the user docs in `docs/user` and their screenshots in step with the app. A run works on the branch it is started on:

1. Checks every docs screenshot against the app built from that branch (`studio-capture check`). It runs in a Linux container with the browser driver, as the docs images are captured, so no image carries the window chrome of macOS or Windows. The four shots only Studio Desktop has (Annotate, the CLI installer) are checked on Studio Desktop under a virtual display in the same container.
2. Lists what changed: the `RELEASE-NOTES.txt` section for a release, or on `trunk` the pull requests merged since the docs last changed.
3. Stops there when nothing changed and every screenshot matches.
4. Otherwise an agent (Claude Code, following `scripts/docs-refresh/agent-instructions.md`) updates the pages, repairs and recaptures the shots that moved, and for a release writes the changelog entry.
5. Fails if the agent changed anything outside `docs/user`, or if a page shows an image that does not exist.
6. A second step, on an agent with the bot's Git access, applies the change and opens a pull request from `docs-refresh/<version or branch>` against the branch, or adds a commit to the one already open. A person reviews and merges it.

Nothing is published: the website still deploys by hand (see [`docs/user/README.md`](user/README.md#how-the-docs-get-published)).

To start a run, create a [new build](https://buildkite.com/automattic/studio) on the branch with these environment variables:

| Variable | Purpose |
| --- | --- |
| `PIPELINE=docs-refresh.yml` | Required: selects this pipeline |
| `DOCS_REFRESH_VERSION` | The release to document. Defaults to the version of a `release/<version>` branch |
| `DOCS_REFRESH_PROMPT` | An extra instruction for the agent, such as a page to recheck. The agent then runs even when nothing changed |
| `DOCS_REFRESH_CHECK_ONLY=true` | Stop after the screenshot check and the list of changes, without running the agent |
| `DOCS_REFRESH_DRY_RUN=true` | Push nothing: the change is uploaded as the `docs-refresh.patch` artifact |

- **For a release**: run it on `release/<version>` after code freeze, once the draft release notes are in, so the docs merge before the release is finalized. Run it on the release branch, not on `trunk`: `trunk` moves on after the freeze, and its screenshots would show an app the release does not ship.
- **On a cadence**: a Buildkite schedule on `trunk` with `PIPELINE=docs-refresh.yml`.

**On your machine**: `scripts/docs-refresh/run-local.sh [<commit or branch>]` runs the first step in the same container with Docker, on a copy of the commit in a Docker volume, so your checkout is untouched and the screenshots come out as they do in CI. The agent runs with `ANTHROPIC_API_KEY` or, on your own machine, `CLAUDE_CODE_OAUTH_TOKEN` (a Claude subscription's token, from `claude setup-token`); without either it stops after the check. Apply the result with `git apply --index docs-refresh-output/local.patch`. Nothing is pushed.

The first step needs `ANTHROPIC_API_KEY`, the second `GITHUB_TOKEN`. The brief, the screenshot results with pictures of the differences, the agent's summary and its whole run (`agent.jsonl`, with its turns and cost in `agent.json`) are uploaded as artifacts of every run. The run fails when the agent stops before it finishes, as it does on reaching `DOCS_REFRESH_MAX_BUDGET_USD` (default 25).

## Running Lanes Locally

Lanes can be run locally for testing. Common requirements are Ruby and Bundler. Additional credentials depend on the lane:

- `publish_npm_package` requires `GITHUB_TOKEN`
- Build-upload lanes such as `distribute_release_build` require `WPCOM_API_TOKEN`
- Lanes that trigger Buildkite builds from a local machine require `BUILDKITE_TOKEN`

```sh

# Running these lanes locally will always print a description of what the lane will do with a confirmation prompt
bundle exec fastlane code_freeze version:"1.8.0"
bundle exec fastlane new_beta_release version:"1.8.0"
bundle exec fastlane finalize_release version:"1.8.0"
bundle exec fastlane publish_release version:"1.8.0"

# Standalone wp-studio npm release (CLI-only patch, no app release)
bundle exec fastlane prepare_npm_release version:"1.8.1"   # bump + open PR
# After the PR merges:
bundle exec fastlane publish_npm_package version:"1.8.1"   # tag the bump commit + dispatch workflow

# Beta of the same flow (publishes with --tag next):
bundle exec fastlane prepare_npm_release version:"1.8.1-beta1"
bundle exec fastlane publish_npm_package version:"1.8.1-beta1"
```

## Reference

- [Buildkite pipelines](https://buildkite.com/automattic/studio)
- [ReleasesV2 scenarios](https://releases.a8c.com/)
- [Fastfile](../fastlane/Fastfile) — all lane implementations
- [Localization](localization.md) — string extraction and translation workflow
