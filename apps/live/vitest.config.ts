import path from 'path';
import { defineProject, mergeConfig } from 'vitest/config';
import sharedConfig from '../../vitest.shared.ts';

const __dirname = import.meta.dirname;

export default mergeConfig(
	sharedConfig,
	defineProject( {
		test: {
			name: 'live',
			environment: 'jsdom',
			include: [ 'src/**/*.test.ts' ],
		},
		resolve: {
			alias: {
				'@studio/agent': path.resolve( __dirname, '../../packages/agent' ),
				'@studio/common': path.resolve( __dirname, '../../packages/common' ),
				'@studio/design-md': path.resolve( __dirname, '../../packages/design-md/index.ts' ),
				'@studio/blocks-engine': path.resolve( __dirname, '../../packages/blocks-engine/index.ts' ),
				'@studio/images': path.resolve( __dirname, '../../packages/images/index.ts' ),
				'@studio/providers': path.resolve( __dirname, '../../packages/providers' ),
			},
		},
	} )
);
