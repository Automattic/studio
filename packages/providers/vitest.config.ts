import { defineProject, mergeConfig } from 'vitest/config';
import sharedConfig from '../../vitest.shared.ts';

export default mergeConfig(
	sharedConfig,
	defineProject( {
		test: {
			name: 'providers',
			include: [ '**/*.test.ts' ],
			// The SSH tests run real shells, up to hundreds of processes in one test.
			testTimeout: 30_000,
		},
	} )
);
