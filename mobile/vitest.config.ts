import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig( {
	resolve: {
		alias: {
			'@studio/providers': path.resolve( __dirname, '../packages/providers' ),
		},
	},
} );
