import path from 'path';
import { defineProject, mergeConfig } from 'vitest/config';
import sharedConfig from '../../vitest.shared.ts';

const __dirname = import.meta.dirname;

export default mergeConfig(
	sharedConfig,
	defineProject( {
		test: {
			name: 'live',
			include: [ 'src/**/*.test.ts' ],
		},
		resolve: {
			alias: {
				'@studio/agent': path.resolve( __dirname, '../../packages/agent' ),
				'@studio/common': path.resolve( __dirname, '../../packages/common' ),
				'@studio/design-md': path.resolve( __dirname, '../../packages/design-md/index.ts' ),
				'@studio/designer': path.resolve( __dirname, '../../packages/designer/index.ts' ),
				'@studio/blocks-engine': path.resolve( __dirname, '../../packages/blocks-engine/index.ts' ),
				'@studio/providers': path.resolve( __dirname, '../../packages/providers' ),
			},
		},
	} )
);
