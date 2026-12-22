import EventEmitter from 'node:events';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { readActiveThemeSlug, readGlobalStyles } from './site-identity';
import type { ExecuteCliCommand } from '../lib/cli-process';
import type { AddressInfo } from 'node:net';

vi.mock( '@studio/common/lib/admin-api-secret', () => ( {
	ADMIN_API_SECRET_HEADER: 'X-Studio-Admin-Secret',
	getAdminApiSecret: async () => 'secret',
} ) );

let server: Server | undefined;

afterEach( () => {
	server?.close();
	server = undefined;
} );

async function startSite( status: number, body: string, headers = {} ) {
	const requests: Array< { request: IncomingMessage; body: string } > = [];
	server = createServer( async ( request, response ) => {
		let received = '';
		for await ( const chunk of request ) received += chunk;
		requests.push( { request, body: received } );
		response.writeHead( status, headers ).end( body );
	} );
	await new Promise< void >( ( resolve ) => server!.listen( 0, 'localhost', resolve ) );
	const { port } = server.address() as AddressInfo;
	return { requests, site: { path: '/sites/example', port } };
}

// Nothing listens on port 1.
const stoppedSite = { path: '/sites/example', port: 1 };

function wpCli( event: 'success' | 'failure', payload: unknown ) {
	return vi.fn( () => {
		const emitter = new EventEmitter();
		setImmediate( () => emitter.emit( event, payload ) );
		return [ emitter, {} ];
	} ) as unknown as ExecuteCliCommand;
}

const wpCliPrints = ( value: unknown ) =>
	wpCli( 'success', { result: { stdout: JSON.stringify( value ) } } );

it.each( [ { settings: {}, styles: {} }, null ] )(
	'reads global styles from the running site without WP-CLI: %j',
	async ( styles ) => {
		const { site, requests } = await startSite( 200, JSON.stringify( styles ) );
		const execute = wpCliPrints( styles );
		expect( await readGlobalStyles( execute, site ) ).toEqual( styles );
		expect( execute ).not.toHaveBeenCalled();
		expect( requests ).toHaveLength( 1 );
		expect( requests[ 0 ].request.headers[ 'x-studio-admin-secret' ] ).toBe( 'secret' );
		expect( requests[ 0 ].body ).toBe( 'action=get_global_styles' );
	}
);

it.each( [
	[ 'an older Studio started it', 400, '{"error":"Unknown action"}', {} ],
	[ 'a plugin answers with a page', 200, '<html></html>', {} ],
	[ 'a plugin redirects', 302, '', { Location: '/elsewhere' } ],
] )( 'falls back to WP-CLI when %s', async ( _reason, status, body, headers ) => {
	const { site, requests } = await startSite( status, body, headers );
	const styles = { settings: { a: 1 }, styles: {} };
	const execute = wpCliPrints( styles );
	expect( await readGlobalStyles( execute, site ) ).toEqual( styles );
	expect( requests ).toHaveLength( 1 );
	expect( execute ).toHaveBeenCalledWith(
		[ 'wp', '--path', '/sites/example', 'studio', 'get-global-styles' ],
		{ output: 'capture' }
	);
} );

it( 'rejects when neither the site nor WP-CLI answers, so the UI can offer a retry', async () => {
	const execute = wpCli( 'failure', { error: new Error( 'Could not read styles' ) } );
	await expect( readGlobalStyles( execute, stoppedSite ) ).rejects.toThrow(
		'Could not read styles'
	);
} );

it( 'reads the active theme from the running site, or WP-CLI when it is stopped', async () => {
	const theme = {
		name: 'Bakery',
		path: '/themes/bakery',
		slug: 'bakery',
		isBlockTheme: true,
		supportsWidgets: false,
		supportsMenus: false,
	};
	const { site } = await startSite( 200, '"running"' );
	const execute = wpCliPrints( theme );
	expect( await readActiveThemeSlug( execute, site ) ).toBe( 'running' );
	expect( execute ).not.toHaveBeenCalled();
	expect( await readActiveThemeSlug( execute, stoppedSite ) ).toBe( 'bakery' );
	expect(
		await readActiveThemeSlug( wpCli( 'failure', { error: new Error() } ), stoppedSite )
	).toBeUndefined();
} );
