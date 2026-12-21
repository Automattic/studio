import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONFIG_VERSION } from '@studio/common/lib/config/schema';
import { getConfigPath } from '@studio/common/lib/config/store';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prepareConfig } from 'cli/lib/config-startup';

let configDir: string;

beforeEach( () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-config-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
} );

afterEach( () => {
	delete process.env.DEV_CONFIG_DIR;
	rmSync( configDir, { recursive: true, force: true } );
} );

describe( 'prepareConfig', () => {
	it( 'reports nothing when the config file can be read', async () => {
		expect( await prepareConfig( '1.0.0' ) ).toBeUndefined();
	} );

	it( 'asks for an update when a newer build wrote the config file', async () => {
		writeFileSync( getConfigPath(), JSON.stringify( { version: CONFIG_VERSION + 1 } ) );

		expect( await prepareConfig( '1.0.0' ) ).toContain( 'newer version' );
	} );

	// Root and Windows ignore the file mode.
	it.skipIf( process.platform === 'win32' || process.getuid?.() === 0 )(
		'names the config file when the CLI is not allowed to open it',
		async () => {
			writeFileSync( getConfigPath(), JSON.stringify( { version: CONFIG_VERSION } ) );
			chmodSync( getConfigPath(), 0o000 );

			const message = await prepareConfig( '1.0.0' );

			expect( message ).toContain( 'not allowed to open' );
			expect( message ).toContain( getConfigPath() );
		},
		// The config store retries a refused read for 7.5 seconds before it gives up.
		15_000
	);
} );
