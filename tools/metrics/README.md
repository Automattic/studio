# Performance Metrics Testing

This directory contains tools for measuring and tracking performance metrics in the Studio application.

## Running Performance Tests

To run the performance tests:

```bash
# Package the application first
npm run package

# Run the performance tests
npm run test:metrics
```

This will:

1. Package the application (to ensure testing against the production build)
2. Run the performance tests using Playwright
3. Generate a performance reports in `tools/metrics/artifacts/performance-metrics.json` and output the results to the console

## How It Works

The performance tests simulate key user workflows and measure the time they take to complete. Currently, we measure:

- **siteCreation**: How long it takes to create a new WordPress site and have it running
- **siteStartup**: How long it takes to restart an existing site
- **siteEditorLoad**: How long it takes to load the site editor (from navigation until the first block appears)
- **blueprintLightCold**, **blueprintLightWarm**, **blueprintHeavyCold** and **blueprintHeavyWarm**: How long it takes to create a site from a Blueprint with 2 small plugins (light) or with 4 large ones (heavy), the first time (cold) and again (warm)
- **siteNavigationFeedback** and **siteNavigation**: After a click on another site in the sidebar, how long until the sidebar first responds, and how long until the app shows that site, in a workspace of 12 stopped sites with 3 chats each
- **settingsNavigation**: How long Settings takes to show another section after a click on it, in the same workspace
- **chatStreaming**: While an agent's replies arrive in the open chat, how long the window is busy with each update, in a workspace of 80 stopped sites with a chat each

- **cpuIdle** and **cpuNoSites**: The CPU time everything Studio runs takes in a minute while nobody uses it, with one site running and with no sites yet. 600 ms is 1% of one core. On Linux `ps` counts whole seconds, so a quiet app reads as 0 there.

Two suites measure something other than time:

- **appSizeMac**: The size of the packaged app, in bytes
- **memoryIdle** and **memoryPeak**: The memory of everything Studio runs, in bytes.
- **memoryIdleReal**: The same processes at rest, without counting the memory they share once for each, in bytes. This is close to what Activity Monitor shows, and what Studio really takes from the computer.

## Comparing Performance Between Commits

You can compare performance metrics between different commits or branches:

```bash
npm -w compare-perf run compare -- perf <commit1> <commit2>
```

This tool is useful for:

- Testing performance impact of code changes
- Identifying performance regressions
- Benchmarking improvements in new features

## CodeVitals Integration

Performance metrics from the `trunk` branch are automatically sent to [CodeVitals](https://codevitals.run/public/Automattic/studio/metrics) for tracking and visualization. This helps in tracking performance trends over time and detecting regressions.

The metrics are sent when:

1. A workflow runs on the `trunk` branch
2. The `CODEVITALS_AUTH_TOKEN` secret is available in the GitHub repository

Note that the job sends the metrics for the current command and a reference commit as well. This allows CodeVitals to compare the performance metrics between the two commits and normalize the current commit's values to avoid the CI fluctuations.

## Understanding the Results

The `performance-metrics.json` output file contains a summary of the results, example:

```json
{
	"siteCreation": 6150,
	"siteStartup": 3946
}
```

Times are in milliseconds (ms), sizes and memory are in bytes, and lower values indicate better performance.
