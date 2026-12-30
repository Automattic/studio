/**
 * @vitest-environment node
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getWpOrgPackageZip } from '../wporg-packages';
import type { AddressInfo } from 'node:net';

describe( 'WordPress.org package HEAD checks', () => {
	const latest = '/plugin/forms.latest-stable.zip';
	const fingerprint = '/plugin/forms.zip';
	const requests: string[] = [];
	let failOnce: string | undefined;
	let missing: string | undefined;
	const server = http.createServer( ( req, res ) => {
		requests.push( `${ req.method } ${ req.url }` );
		if ( req.url === missing ) {
			res.writeHead( 404 ).end();
		} else if ( failOnce && req.method === 'HEAD' && req.url === failOnce ) {
			failOnce = undefined;
			res.writeHead( 502 ).end();
		} else if ( req.url === latest ) {
			res.writeHead( 302, { Location: fingerprint } ).end();
		} else if ( req.url === fingerprint ) {
			res
				.writeHead( 200, { 'Content-Length': 3 } )
				.end( req.method === 'HEAD' ? undefined : 'zip' );
		} else {
			res.writeHead( 404 ).end();
		}
	} );
	let baseUrl: string;
	let cacheDirectory: string;

	beforeAll( async () => {
		await new Promise< void >( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
		baseUrl = `http://127.0.0.1:${ ( server.address() as AddressInfo ).port }`;
	} );
	afterAll( () => {
		server.closeAllConnections();
		server.close();
	} );

	beforeEach( async () => {
		requests.length = 0;
		failOnce = undefined;
		missing = undefined;
		cacheDirectory = await fs.mkdtemp( path.join( os.tmpdir(), 'wporg-packages-test-' ) );
	} );

	afterEach( async () => {
		await fs.rm( cacheDirectory, { recursive: true, force: true } );
	} );

	it.each( [ latest, fingerprint ] )( 'retries a 502 from HEAD %s', async ( url ) => {
		failOnce = url;
		const zip = await getWpOrgPackageZip( 'plugin', 'forms', { baseUrl, cacheDirectory } );
		expect( await fs.readFile( zip, 'utf8' ) ).toBe( 'zip' );
		expect( requests.filter( ( request ) => request === `HEAD ${ url }` ) ).toHaveLength( 2 );
	} );

	it.each( [ latest, fingerprint ] )( 'does not retry a 404 from HEAD %s', async ( url ) => {
		missing = url;
		await expect(
			getWpOrgPackageZip( 'plugin', 'forms', { baseUrl, cacheDirectory } )
		).rejects.toThrow( `Not found on WordPress.org: ${ baseUrl }${ url }` );
		expect( requests ).toEqual(
			url === latest ? [ `HEAD ${ latest }` ] : [ `HEAD ${ latest }`, `HEAD ${ fingerprint }` ]
		);
	} );
} );
