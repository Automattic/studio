import { beforeAll, beforeEach } from 'vitest';
import { resetLivePostContentObservations } from '@studio/agent/core/tools/live-post-content';

// After the test file's own imports, so its module mocks reach the platform too.
beforeAll( async () => {
	await import( '@studio/agent/node/platform' );
} );

beforeEach( () => {
	resetLivePostContentObservations();
} );
