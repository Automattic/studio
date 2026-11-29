import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';

const { search } = vi.hoisted( () => ( { search: vi.fn() } ) );
vi.mock( '@studio/agent/node/sessions/message-search', () => ( {
	searchSessionMessages: search,
} ) );

let server: LocalServer;
let root: string;

beforeEach( async () => {
	root = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-search-route-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', root );
	search.mockReset();
	server = await startLocalServer( {
		cliBinary: path.join( root, 'cli.mjs' ),
		sessionsRoot: path.join( root, 'sessions' ),
		sitesRoot: path.join( root, 'sites' ),
		port: 0,
	} );
} );

afterEach( async () => {
	await server.close();
	vi.unstubAllEnvs();
	await fs.rm( root, { recursive: true, force: true } );
} );

describe( 'message search route', () => {
	it( 'returns results from the shared search', async () => {
		const results = [ { sessionId: 'chat', entryId: 'one', snippet: 'Use wool' } ];
		search.mockResolvedValue( results );
		const response = await fetch( `${ server.url }/api/sessions/search-messages`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify( { query: 'wool', sessionIds: [ 'chat' ] } ),
		} );
		expect( await response.json() ).toEqual( results );
		expect( search ).toHaveBeenCalledWith(
			path.join( root, 'sessions' ),
			'wool',
			[ 'chat' ],
			expect.any( AbortSignal )
		);
	} );

	it( 'stops the search when the client disconnects', async () => {
		search.mockImplementation(
			( _root: string, _query: string, _ids: string[], signal: AbortSignal ) =>
				new Promise( ( _resolve, reject ) => {
					signal.addEventListener( 'abort', () => reject( signal.reason ), { once: true } );
				} )
		);
		const controller = new AbortController();
		const request = fetch( `${ server.url }/api/sessions/search-messages`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify( { query: 'wool', sessionIds: [ 'chat' ] } ),
			signal: controller.signal,
		} ).catch( ( error ) => error );
		await vi.waitFor( () => expect( search ).toHaveBeenCalled() );
		const signal = search.mock.calls[ 0 ][ 3 ] as AbortSignal;
		controller.abort();
		expect( ( await request ).name ).toBe( 'AbortError' );
		await vi.waitFor( () => expect( signal.aborted ).toBe( true ) );
	} );
} );
