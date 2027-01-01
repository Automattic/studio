/**
 * @vitest-environment node
 */
import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { downloadFile } from '../download-file';
import { isNetworkError } from '../network-utils';

describe( 'downloadFile', () => {
	const largeBody = Buffer.alloc( 8 * 1024 * 1024, 1 );
	const requests = new Map< string, number >();
	const server = http.createServer( ( req, res ) => {
		const url = req.url ?? '';
		const attempt = ( requests.get( url ) ?? 0 ) + 1;
		requests.set( url, attempt );
		if ( url === '/retry' ) {
			res.writeHead( attempt === 1 ? 502 : 200 ).end( 'zip' );
		} else if ( url === '/bad-gateway' ) {
			res.writeHead( 502 ).end( 'Bad Gateway' );
		} else if ( url === '/truncated' ) {
			res.writeHead( 200, { 'Content-Length': largeBody.length * 2 } );
			res.write( largeBody );
		} else if ( url === '/missing' ) {
			res.writeHead( 404 ).end();
		} else if ( req.url === '/redirect-same' ) {
			res.writeHead( 302, { Location: '/data' } ).end();
		} else if ( req.url === '/redirect-other' ) {
			res
				.writeHead( 302, {
					Location: `http://localhost:${ ( server.address() as AddressInfo ).port }/data`,
				} )
				.end();
		} else if ( req.url === '/data' ) {
			res.writeHead( 200 ).end( 'download' );
		} else if ( req.url === '/slow-body' ) {
			res.writeHead( 200 ).write( 'part1-' );
			setTimeout( () => res.end( 'part2' ), 6_000 );
		} else if ( req.url === '/closing' ) {
			res.writeHead( 200, { 'Content-Length': largeBody.length, Connection: 'close' } );
			res.end( largeBody );
		} // '/silent' never responds
	} );
	let base = '';
	const destination = path.join( os.tmpdir(), `download-file-test-${ process.pid }` );

	beforeAll( async () => {
		await new Promise< void >( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
		base = `http://127.0.0.1:${ ( server.address() as AddressInfo ).port }`;
	} );

	afterAll( () => {
		server.closeAllConnections();
		server.close();
		fs.rmSync( destination, { force: true } );
	} );

	const failure = ( url: string ) =>
		downloadFile( url, destination ).then(
			() => null,
			( e: unknown ) => e
		);

	it.each( [
		[ 'connection refused', () => 'http://127.0.0.1:1/file', true ],
		[ 'HTTP error', () => `${ base }/missing`, false ],
	] )( '%s → network error: %s', async ( _label, url, networkError ) => {
		expect( isNetworkError( await failure( url() ) ) ).toBe( networkError );
	} );

	it( 'fails as a network error when no response starts within 5 s', async () => {
		expect( isNetworkError( await failure( `${ base }/silent` ) ) ).toBe( true );
	}, 10_000 );

	it( 'retries a 502 and downloads the successful response', async () => {
		await downloadFile( `${ base }/retry`, destination );
		expect( fs.readFileSync( destination, 'utf8' ) ).toBe( 'zip' );
		expect( requests.get( '/retry' ) ).toBe( 2 );
	} );

	it( 'gives up after three attempts on persistent 502s', async () => {
		await expect( downloadFile( `${ base }/bad-gateway`, destination ) ).rejects.toThrow(
			'Request failed with status code: 502'
		);
		expect( requests.get( '/bad-gateway' ) ).toBe( 3 );
	} );

	it( 'does not retry a 404', async () => {
		const before = requests.get( '/missing' ) ?? 0;
		await expect( downloadFile( `${ base }/missing`, destination ) ).rejects.toThrow(
			'Request failed with status code: 404'
		);
		expect( requests.get( '/missing' ) ).toBe( before + 1 );
	} );

	it( 'does not retry a connection failure after writing part of the body', async () => {
		await expect(
			downloadFile( `${ base }/truncated`, destination, () => server.closeAllConnections() )
		).rejects.toThrow();
		expect( requests.get( '/truncated' ) ).toBe( 1 );
		expect( fs.statSync( destination ).size ).toBeGreaterThan( 0 );
	} );

	it( 'gives a body that has started all the time it needs', async () => {
		await downloadFile( `${ base }/slow-body`, destination );
		expect( fs.readFileSync( destination, 'utf8' ) ).toBe( 'part1-part2' );
	}, 15_000 );

	it( 'downloads a large file from a server that closes the connection after it', async () => {
		await downloadFile( `${ base }/closing`, destination );
		expect( fs.statSync( destination ).size ).toBe( largeBody.length );
	} );

	it( 'allows same-origin redirects and rejects redirects to another origin when restricted', async () => {
		await downloadFile( `${ base }/redirect-same`, destination, undefined, undefined, {
			allowedOrigin: base,
		} );
		expect( fs.readFileSync( destination, 'utf8' ) ).toBe( 'download' );
		await expect(
			downloadFile( `${ base }/redirect-other`, destination, undefined, undefined, {
				allowedOrigin: base,
			} )
		).rejects.toThrow( 'outside the allowed origin' );
	} );
} );
