import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { getSiteVisibility, setSiteVisibility } from '@studio/common/sites/remote-sites';
import { getProviderServices } from '@studio/providers/services';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';

vi.mock( '@studio/common/sites/remote-sites' );
vi.mock( '@studio/common/lib/auth-token', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/auth-token') >() ),
	readAuthToken: vi.fn(),
} ) );
let server: LocalServer;
let configDir: string;
const details = {
	visibility: 'coming-soon' as const,
	url: 'https://example.blog',
	launchStatus: 'launched',
};
beforeEach( async () => {
	vi.clearAllMocks();
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-visibility-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
	vi.mocked( readAuthToken ).mockResolvedValue( { accessToken: 'test-token' } as Awaited<
		ReturnType< typeof readAuthToken >
	> );
	vi.mocked( getSiteVisibility ).mockResolvedValue( details );
	vi.mocked( setSiteVisibility ).mockResolvedValue( details );
	server = await startLocalServer( {
		cliBinary: path.join( configDir, 'cli.mjs' ),
		sessionsRoot: path.join( configDir, 'sessions' ),
		sitesRoot: path.join( configDir, 'sites' ),
		port: 0,
	} );
} );
afterEach( async () => {
	await server.close();
	vi.unstubAllEnvs();
	rmSync( configDir, { recursive: true, force: true } );
} );
it( 'rejects invalid visibility before calling the provider', async () => {
	const response = await fetch( `${ server.url }/api/remote-sites/wpcom/42/visibility`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify( { visibility: 'link' } ),
	} );
	expect( response.status ).toBe( 400 );
	expect( setSiteVisibility ).not.toHaveBeenCalled();
} );

it.each( [
	[ 'wpcom', '42', 42 ],
	[ 'spacefast', 'spc_1', 'spc_1' ],
] as const )( 'routes %s visibility through the shared service', async ( provider, id, siteId ) => {
	const url = `${ server.url }/api/remote-sites/${ provider }/${ id }/visibility`;
	expect( await ( await fetch( url ) ).json() ).toEqual( details );
	const response = await fetch( url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify( { visibility: 'public' } ),
	} );
	expect( response.status ).toBe( 200 );
	expect( await response.json() ).toEqual( details );
	expect( getSiteVisibility ).toHaveBeenCalledWith( getProviderServices( provider ), siteId );
	expect( setSiteVisibility ).toHaveBeenCalledWith(
		getProviderServices( provider ),
		siteId,
		'public'
	);
} );
