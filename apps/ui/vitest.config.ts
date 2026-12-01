import { designInspectorPlugin } from './design-inspector-plugin';
import { skillDescriptionsPlugin } from './skill-descriptions-plugin';
import path from 'path';
import { defineProject, mergeConfig } from 'vitest/config';
import sharedConfig from '../../vitest.shared.ts';

const __dirname = import.meta.dirname;

export default mergeConfig(
	sharedConfig,
	defineProject( {
		plugins: [ designInspectorPlugin(), skillDescriptionsPlugin() ],
		test: {
			name: 'ui',
			testTimeout: 20_000,
			include: [ 'src/**/*.test.{ts,tsx}' ],
			setupFiles: [
				path.resolve( __dirname, '../../packages/ds/vitest.setup.ts' ),
				path.resolve( __dirname, './vitest.setup.ts' ),
			],
		},
		resolve: {
			alias: {
				'@': path.resolve( __dirname, 'src' ),
				'@studio/common': path.resolve( __dirname, '../../packages/common' ),
				'@studio/agent': path.resolve( __dirname, '../../packages/agent' ),
				'@studio/providers': path.resolve( __dirname, '../../packages/providers' ),
				// See `vite.config.ts` for why this subpath needs an explicit alias.
				'@wp-playground/blueprints/blueprint-schema-validator': path.resolve(
					__dirname,
					'../../node_modules/@wp-playground/blueprints/blueprint-schema-validator.js'
				),
			},
		},
	} )
);
