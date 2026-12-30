import { beforeAll } from 'vitest';

// After the test file's own imports, so its module mocks reach the platform too.
beforeAll( async () => {
	await import( '@studio/agent/node/platform' );
} );
