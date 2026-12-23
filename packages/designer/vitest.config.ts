import { defineProject, mergeConfig } from 'vitest/config';
import sharedConfig from '../../vitest.shared.ts';

export default mergeConfig(
	sharedConfig,
	defineProject( {
		test: {
			name: 'designer',
			include: [ '**/*.test.ts' ],
			// Some encode and decode whole pages of pixels.
			testTimeout: 30_000,
		},
	} )
);
