import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';

let server: LocalServer;
let configDir: string;
const onUnhandledRejection = vi.fn();

beforeEach( async () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-account-sites-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
	onUnhandledRejection.mockClear();
	process.on( 'unhandledRejection', onUnhandledRejection );
	server = await startLocalServer( {
		cliBinary: path.join( configDir, 'cli.mjs' ),
		sessionsRoot: path.join( configDir, 'sessions' ),
		sitesRoot: path.join( configDir, 'sites' ),
		port: 0,
	} );
} );

afterEach( async () => {
	await server.close();
	process.off( 'unhandledRejection', onUnhandledRejection );
	vi.unstubAllEnvs();
	rmSync( configDir, { recursive: true, force: true } );
} );

// An unhandled rejection ends the `studio ui` process, even after the route has replied.
it( 'replies with an error and no unhandled rejection when nobody is signed in', async () => {
	const response = await fetch( `${ server.url }/api/remote-sites/wpcom/account` );

	expect( response.status ).toBe( 500 );
	expect( await response.json() ).toEqual( {
		error: 'Log in to WordPress.com to sync sites.',
	} );
	expect( onUnhandledRejection ).not.toHaveBeenCalled();
} );
