import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { StaticFiles } from 'cli/lib/native-php/static-files';
import type { AddressInfo } from 'net';

describe( 'StaticFiles', () => {
	let sitePath: string;
	let server: http.Server;
	let baseUrl: string;
	let phpRequests: string[] = [];

	beforeAll( async () => {
		sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-static-files-' ) );
		fs.mkdirSync( path.join( sitePath, 'wp-includes' ) );
		fs.writeFileSync( path.join( sitePath, 'wp-includes', 'app.js' ), 'console.log(1);' );
		fs.writeFileSync( path.join( sitePath, 'clip.mp4' ), '0123456789' );
		fs.writeFileSync( path.join( sitePath, 'empty.mp4' ), '' );
		fs.writeFileSync( path.join( sitePath, '.env' ), 'SECRET=1' );

		// Stands in for the proxy in front of PHP's built-in server, which serves existing files
		// and answers 404 for private ones such as dotfiles.
		const staticFiles = new StaticFiles( sitePath );
		server = http.createServer( ( req, res ) => {
			if ( staticFiles.answer( req, res ) ) {
				return;
			}
			phpRequests.push( req.url! );
			const isPrivate = req.url!.startsWith( '/.' );
			const file = new URL( req.url!, baseUrl ).pathname;
			const headers: http.IncomingHttpHeaders = {
				'content-type': file.endsWith( '.mp4' ) ? 'video/mp4' : 'text/javascript',
			};
			staticFiles.addValidators( req, isPrivate ? 404 : 200, headers );
			res.writeHead( isPrivate ? 404 : 200, headers as http.OutgoingHttpHeaders );
			res.end( isPrivate ? '' : fs.readFileSync( path.join( sitePath, file ) ) );
		} );
		await new Promise< void >( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
		baseUrl = `http://127.0.0.1:${ ( server.address() as AddressInfo ).port }`;
	} );

	beforeEach( () => {
		phpRequests = [];
	} );

	afterAll( async () => {
		await new Promise( ( resolve ) => server.close( resolve ) );
		fs.rmSync( sitePath, { recursive: true, force: true } );
	} );

	it( 'serves a file PHP has served, with its content type, and revalidates it without PHP', async () => {
		const url = `${ baseUrl }/wp-includes/app.js?ver=1`;
		const first = await fetch( url );
		const etag = first.headers.get( 'etag' )!;
		expect( etag ).toMatch( /^W\/"/ );
		expect( first.headers.get( 'cache-control' ) ).toBe( 'no-cache' );

		const again = await fetch( url );
		expect( again.status ).toBe( 200 );
		expect( again.headers.get( 'content-type' ) ).toBe( 'text/javascript' );
		expect( await again.text() ).toBe( 'console.log(1);' );

		const unchanged = await fetch( url, { headers: { 'If-None-Match': etag } } );
		expect( unchanged.status ).toBe( 304 );

		const file = path.join( sitePath, 'wp-includes', 'app.js' );
		fs.writeFileSync( file, 'console.log(2);' );
		fs.utimesSync( file, new Date(), new Date( Date.now() + 5000 ) );
		const changed = await fetch( url, { headers: { 'If-None-Match': etag } } );
		expect( changed.status ).toBe( 200 );
		expect( await changed.text() ).toBe( 'console.log(2);' );

		expect( phpRequests ).toEqual( [ '/wp-includes/app.js?ver=1' ] );
	} );

	it( 'leaves a path PHP keeps private to PHP, even with a matching validator', async () => {
		const stats = fs.statSync( path.join( sitePath, '.env' ) );
		const etag = `W/"${ stats.size.toString( 16 ) }-${ Math.floor( stats.mtimeMs ).toString(
			16
		) }"`;

		const response = await fetch( `${ baseUrl }/.env`, { headers: { 'If-None-Match': etag } } );
		expect( response.status ).toBe( 404 );
		expect( response.headers.get( 'etag' ) ).toBeNull();
		const range = await fetch( `${ baseUrl }/.env`, { headers: { Range: 'bytes=0-' } } );
		expect( range.status ).toBe( 404 );
		expect( range.headers.has( 'accept-ranges' ) ).toBe( false );
		expect( phpRequests ).toEqual( [ '/.env', '/.env' ] );
	} );

	describe( 'byte ranges', () => {
		let url: string;
		let first: Response;

		beforeAll( async () => {
			url = `${ baseUrl }/clip.mp4`;
			first = await fetch( url, { headers: { Range: 'bytes=0-' } } );
		} );

		it( 'lets PHP serve the first request and advertises support for subsequent seeks', async () => {
			expect( first.status ).toBe( 200 );
			expect( first.headers.get( 'accept-ranges' ) ).toBe( 'bytes' );
			expect( await first.text() ).toBe( '0123456789' );
		} );

		it.each( [
			[ 'bytes=3-5', '3-5', '345' ],
			[ 'bytes=8-', '8-9', '89' ],
			[ 'bytes=-3', '7-9', '789' ],
			[ 'bytes=-20', '0-9', '0123456789' ],
			[ 'Bytes=9-20', '9-9', '9' ],
		] )( 'serves %s without PHP', async ( range, bounds, body ) => {
			const res = await fetch( url, { headers: { range } } );
			expect( res.status ).toBe( 206 );
			expect( res.headers.get( 'content-type' ) ).toBe( 'video/mp4' );
			expect( res.headers.get( 'content-range' ) ).toBe( `bytes ${ bounds }/10` );
			expect( res.headers.get( 'content-length' ) ).toBe( String( body.length ) );
			expect( res.headers.get( 'etag' ) ).toBe( first.headers.get( 'etag' ) );
			expect( await res.text() ).toBe( body );
			expect( phpRequests ).toEqual( [] );
		} );

		it.each( [ 'bytes=10-', 'bytes=-0' ] )(
			'rejects an unsatisfiable range %s',
			async ( range ) => {
				const res = await fetch( url, { headers: { range } } );
				expect( res.status ).toBe( 416 );
				expect( res.headers.get( 'content-range' ) ).toBe( 'bytes */10' );
				expect( await res.text() ).toBe( '' );
			}
		);

		it( 'rejects a range on an empty file', async () => {
			const empty = `${ baseUrl }/empty.mp4`;
			await fetch( empty, { method: 'HEAD' } );
			const res = await fetch( empty, { headers: { Range: 'bytes=0-' } } );
			expect( res.status ).toBe( 416 );
			expect( res.headers.get( 'content-range' ) ).toBe( 'bytes */0' );
		} );

		it.each( [ 'bytes=-', 'bytes=2-1', 'bytes=0-1,4-6', 'items=0-1' ] )(
			'ignores unsupported or invalid range %s',
			async ( range ) => {
				const res = await fetch( url, { headers: { range } } );
				expect( res.status ).toBe( 200 );
				expect( res.headers.has( 'content-range' ) ).toBe( false );
				expect( await res.text() ).toBe( '0123456789' );
			}
		);

		it( 'ignores ranges for HEAD and when If-Range cannot be strongly validated', async () => {
			const headers = { Range: 'bytes=2-3' };
			const head = await fetch( url, { method: 'HEAD', headers } );
			expect( head.status ).toBe( 200 );
			expect( head.headers.get( 'content-length' ) ).toBe( '10' );
			for ( const field of [ 'etag', 'last-modified' ] ) {
				const res = await fetch( url, {
					headers: { ...headers, 'If-Range': first.headers.get( field )! },
				} );
				expect( res.status ).toBe( 200 );
				expect( await res.text() ).toBe( '0123456789' );
			}
			const unchanged = await fetch( url, {
				headers: { ...headers, 'If-None-Match': first.headers.get( 'etag' )! },
			} );
			expect( unchanged.status ).toBe( 304 );
		} );
	} );
} );
