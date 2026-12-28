import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getNativePhpMyAdminWpEnvPath } from '../phpmyadmin';
import { getSiteRuntimeDirectory } from '../site-runtime';

describe( 'getSiteRuntimeDirectory', () => {
	let configDirectory: string;

	beforeEach( () => {
		configDirectory = fs.realpathSync.native(
			fs.mkdtempSync( path.join( os.tmpdir(), 'studio-site-runtime-' ) )
		);
		vi.stubEnv( 'DEV_CONFIG_DIR', configDirectory );
	} );

	afterEach( () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		fs.rmSync( configDirectory, { recursive: true, force: true } );
	} );

	it( 'keeps the files a running site needs out of the temp folder, which macOS cleans', () => {
		const directory = path.join( configDirectory, 'site-runtime', 'site-1' );
		expect( getSiteRuntimeDirectory( 'site-1' ) ).toBe( directory );
		expect( path.dirname( getNativePhpMyAdminWpEnvPath( { siteId: 'site-1' } ) ) ).toBe(
			directory
		);
	} );

	it( 'resolves an 8.3 short name on Windows, whose ~ breaks PHP settings', () => {
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
		vi.stubEnv( 'DEV_CONFIG_DIR', path.join( configDirectory, 'BUILDK~1' ) );
		const longName = path.join( configDirectory, 'buildkite-agent' );
		vi.spyOn( fs.realpathSync, 'native' ).mockReturnValue( longName );

		expect( getSiteRuntimeDirectory( 'site-1' ) ).toBe(
			path.join( longName, 'site-runtime', 'site-1' )
		);
	} );

	it.each( [ '', '.', '..', '../sites', 'a/b' ] )( 'refuses the site ID "%s"', ( siteId ) => {
		expect( () => getSiteRuntimeDirectory( siteId ) ).toThrow( 'Invalid site ID' );
	} );
} );
