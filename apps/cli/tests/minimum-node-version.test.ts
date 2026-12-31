// @vitest-environment node
import { expect, it } from 'vitest';
import { getUnsupportedNodeVersionMessage } from '../lib/node-version';
import { baseConfig } from '../vite.config.base';

// undici, which `studio mcp`, `studio code` and downloads load, crashes without the zstd support
// Node.js got in 22.15.
it( 'asks for an upgrade on a Node.js version without zstd', () => {
	const minimum = JSON.parse( baseConfig.define?.__MINIMUM_NODE_VERSION__ );

	expect( getUnsupportedNodeVersionMessage( 'v22.14.0', minimum ) ).toContain(
		'You are running v22.14.0.'
	);
	expect( getUnsupportedNodeVersionMessage( 'v22.15.0', minimum ) ).toBeUndefined();
} );
