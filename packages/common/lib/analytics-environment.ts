// Test runners, CI jobs and E2E runs start Studio with a fresh config each time, so whatever they
// send counts as a new install. Both analytics senders (Tracks and MC Stats) refuse to send from
// them. `VITEST` covers unit tests even when the machine already sets `NODE_ENV`, which keeps
// Vitest from setting it to `test`.
export function isAutomatedRun(): boolean {
	return Boolean(
		process.env.VITEST || process.env.CI || process.env.E2E || process.env.NODE_ENV === 'test'
	);
}

// Sent as `is_test` on every Tracks event: whether the event comes from a developer's or a test
// environment rather than from someone using Studio. Environment-based, never user-based (`is_a11n`
// says who is acting). Each wrapper adds its own dev-build check. `DEV_CONFIG_DIR` points Studio at
// a throwaway config (`npm run start:test`, E2E and the agent evals).
export function isTestEnvironment(): boolean {
	return Boolean(
		isAutomatedRun() ||
			process.env.NODE_ENV === 'development' ||
			process.env.DEV_CONFIG_DIR ||
			process.env.STUDIO_EVAL_DAEMON === '1'
	);
}
