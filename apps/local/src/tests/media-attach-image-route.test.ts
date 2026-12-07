import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { startLocalServer } from '../index';
import type { AddressInfo } from 'node:net';

it.each( [
	{ mode: 'local browser', allowImageDownloads: true, expectedStatus: 200 },
	{ mode: 'hosted', allowImageDownloads: undefined, expectedStatus: 404 },
] )(
	'returns $expectedStatus for an image on a local development server in $mode mode',
	async ( { allowImageDownloads, expectedStatus } ) => {
		const root = await mkdtemp( path.join( os.tmpdir(), 'studio-attach-image-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', path.join( root, 'config' ) );
		const image = Buffer.from(
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG1sAAAAASUVORK5CYII=',
			'base64'
		);
		const imageServer = createServer( ( _request, response ) => {
			response.writeHead( 200, { 'Content-Type': 'image/png' } ).end( image );
		} );
		try {
			imageServer.listen( 0, '127.0.0.1' );
			await once( imageServer, 'listening' );
			const { port } = imageServer.address() as AddressInfo;
			const server = await startLocalServer( {
				cliBinary: path.join( root, 'unused-cli.mjs' ),
				sessionsRoot: path.join( root, 'sessions' ),
				sitesRoot: path.join( root, 'sites' ),
				port: 0,
				allowImageDownloads,
			} );
			try {
				const response = await fetch( `${ server.url }/api/media/attach-image`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify( { url: `http://localhost:${ port }/photo.png` } ),
				} );
				expect( response.status ).toBe( expectedStatus );
				if ( allowImageDownloads ) {
					expect( response.headers.get( 'content-type' ) ).toBe( 'image/png' );
					expect( Buffer.from( await response.arrayBuffer() ) ).toEqual( image );
				}
			} finally {
				await server.close();
			}
		} finally {
			await new Promise< void >( ( resolve ) => imageServer.close( () => resolve() ) );
			vi.unstubAllEnvs();
			await rm( root, { recursive: true, force: true } );
		}
	}
);
