import { defineProject, mergeConfig } from 'vitest/config';
import sharedConfig from '../../vitest.shared.ts';

export default mergeConfig(
	sharedConfig,
	defineProject( {
		test: {
			name: 'harness-bench',
			include: [ 'test/**/*.test.mjs' ],
			environment: 'node',
		},
	} )
);
