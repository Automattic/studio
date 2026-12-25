import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import nock from 'nock';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPhpBinaryPath } from 'cli/lib/dependency-management/paths';
import { ensurePhpBinaryAvailable } from 'cli/lib/dependency-management/php-binary';

const routerPath = path.resolve( import.meta.dirname, '../../php/router.php' );
const phpVersion = resolveSupportedPhpVersion( DEFAULT_PHP_VERSION );
const phpBinaryPath = getPhpBinaryPath( phpVersion );
const assetContents = 'asset bytes with a literal plus';

let root: string;
let fixtureDirectory: string;
let baseUrl: string;
let server: ChildProcess;

async function getAvailablePort(): Promise< number > {
	return await new Promise( ( resolve, reject ) => {
		const socket = net.createServer();
		socket.once( 'error', reject );
		socket.listen( 0, '127.0.0.1', () => {
			const address = socket.address();
			if ( ! address || typeof address === 'string' ) {
				socket.close();
				reject( new Error( 'Could not allocate a port for PHP' ) );
				return;
			}

			socket.close( () => resolve( address.port ) );
		} );
	} );
}

async function waitForServer( url: string ): Promise< void > {
	const deadline = Date.now() + 5000;
	while ( Date.now() < deadline ) {
		try {
			await fetch( url );
			return;
		} catch {
			await new Promise( ( resolve ) => setTimeout( resolve, 25 ) );
		}
	}

	throw new Error( 'PHP server did not start' );
}

async function request(
	requestPath: string,
	headers: http.OutgoingHttpHeaders = {}
): Promise< { status: number; body: string } > {
	return await new Promise( ( resolve, reject ) => {
		http
			.get( `${ baseUrl }${ requestPath }`, { headers }, ( response ) => {
				let body = '';
				response.setEncoding( 'utf8' );
				response.on( 'data', ( chunk ) => ( body += chunk ) );
				response.on( 'end', () => resolve( { status: response.statusCode ?? 0, body } ) );
			} )
			.on( 'error', reject );
	} );
}

// The quadrants of a 40×20 photo as stored, and the corners each one shows in once a viewer turns
// the photo upright as its EXIF orientation says.
const quadrantColors = {
	red: [ 255, 0, 0 ],
	green: [ 0, 255, 0 ],
	blue: [ 0, 0, 255 ],
	white: [ 255, 255, 255 ],
};
type QuadrantColor = keyof typeof quadrantColors;
const uprightCorners: Record< number, QuadrantColor[] > = {
	// Top left, top right, bottom left, bottom right.
	1: [ 'red', 'green', 'blue', 'white' ],
	2: [ 'green', 'red', 'white', 'blue' ],
	3: [ 'white', 'blue', 'green', 'red' ],
	4: [ 'blue', 'white', 'red', 'green' ],
	5: [ 'red', 'blue', 'green', 'white' ],
	6: [ 'blue', 'red', 'white', 'green' ],
	7: [ 'white', 'green', 'blue', 'red' ],
	8: [ 'green', 'white', 'red', 'blue' ],
};
const orientations = Object.keys( uprightCorners ).map( Number );

/** The size a 40×20 photo with this orientation has once upright. */
function uprightSize( orientation: number ): [ number, number ] {
	return orientation >= 5 ? [ 20, 40 ] : [ 40, 20 ];
}

/** `jpeg` with an EXIF segment holding only the orientation tag, after GD's JFIF segment. */
function withOrientation( jpeg: Buffer, orientation: number ): Buffer {
	// A big-endian TIFF header and one IFD entry: tag 0x0112, a SHORT, count 1, the value.
	const tiff = [ 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1 ];
	const payload = Buffer.from( [
		...Buffer.from( 'Exif\0\0', 'latin1' ),
		...tiff,
		0,
		orientation,
		0,
		0,
		0,
		0,
		0,
		0,
	] );
	const header = Buffer.alloc( 4 );
	header.writeUInt16BE( 0xffe1, 0 );
	header.writeUInt16BE( payload.length + 2, 2 );
	const jfifEnd = 4 + jpeg.readUInt16BE( 4 );
	return Buffer.concat( [
		jpeg.subarray( 0, jfifEnd ),
		header,
		payload,
		jpeg.subarray( jfifEnd ),
	] );
}

/** The quadrant color nearest each corner of `image`, in `uprightCorners` order. */
function cornerColors( image: Buffer ): QuadrantColor[] {
	const pixels: number[][] = JSON.parse(
		execFileSync(
			phpBinaryPath,
			[
				'-r',
				`$image = imagecreatefromstring( stream_get_contents( STDIN ) );
				$right = imagesx( $image ) - 4;
				$bottom = imagesy( $image ) - 4;
				echo json_encode( array_map(
					fn( $point ) => array_values( imagecolorsforindex( $image, imagecolorat( $image, ...$point ) ) ),
					[ [ 3, 3 ], [ $right, 3 ], [ 3, $bottom ], [ $right, $bottom ] ]
				) );`,
			],
			{ input: image }
		).toString()
	);
	return pixels.map( ( pixel ) => {
		const distance = ( color: QuadrantColor ) =>
			quadrantColors[ color ].reduce( ( sum, value, i ) => sum + ( value - pixel[ i ] ) ** 2, 0 );
		return ( Object.keys( quadrantColors ) as QuadrantColor[] ).reduce( ( nearest, color ) =>
			distance( color ) < distance( nearest ) ? color : nearest
		);
	} );
}

describe( 'native PHP router', { tags: [ 'e2e' ] }, () => {
	beforeAll( async () => {
		// On Windows, GD and the other extensions load only through the php.ini Studio writes next to
		// the binary, so this file mustn't depend on another test having written it first.
		await ensurePhpBinaryAvailable( phpVersion );
		nock.enableNetConnect( '127.0.0.1' );
		fixtureDirectory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-php-router-' ) );
		root = path.join( fixtureDirectory, 'site' );
		fs.mkdirSync( root );
		fs.writeFileSync( path.join( root, 'logo+large.gif' ), assetContents );
		fs.writeFileSync( path.join( root, 'asset with spaces.gif' ), 'space asset bytes' );
		fs.writeFileSync( path.join( root, 'index.php' ), '<?php http_response_code( 404 );' );
		fs.writeFileSync( path.join( fixtureDirectory, 'secret.txt' ), 'must not be served' );

		for ( const file of [
			'wp-content/database/.ht.sqlite',
			'wp-content/database/backup.sqlite',
			'.well-known/security.txt',
			'../plugin/.git/config',
		] ) {
			fs.mkdirSync( path.dirname( path.join( root, file ) ), { recursive: true } );
			fs.writeFileSync( path.join( root, file ), file );
		}
		const uploads = path.join( root, 'wp-content/uploads/2024/05' );
		fs.mkdirSync( uploads, { recursive: true } );
		for ( const [ file, width, height ] of [
			[ path.join( uploads, 'photo.png' ), 40, 20 ],
			[ path.join( uploads, 'photo.jpg' ), 40, 20 ],
			[ path.join( uploads, 'large-scaled.png' ), 40, 20 ],
			[ path.join( root, 'wp-content/outside.png' ), 40, 20 ],
		] as const ) {
			execFileSync( phpBinaryPath, [
				'-r',
				`$image = imagecreatetruecolor( ${ width }, ${ height } ); image${
					file.endsWith( '.png' ) ? 'png' : 'jpeg'
				}( $image, ${ JSON.stringify( file ) } );`,
			] );
		}

		const quadrants = path.join( fixtureDirectory, 'quadrants.jpg' );
		execFileSync( phpBinaryPath, [
			'-r',
			`$image = imagecreatetruecolor( 40, 20 );
			foreach ( ${ JSON.stringify( Object.values( quadrantColors ) ) } as $i => $rgb ) {
				$x = ( $i % 2 ) * 20;
				$y = intdiv( $i, 2 ) * 10;
				imagefilledrectangle( $image, $x, $y, $x + 19, $y + 9, imagecolorallocate( $image, ...$rgb ) );
			}
			imagejpeg( $image, ${ JSON.stringify( quadrants ) }, 100 );`,
		] );
		for ( const orientation of orientations ) {
			fs.writeFileSync(
				path.join( uploads, `turned-${ orientation }.jpg` ),
				withOrientation( fs.readFileSync( quadrants ), orientation )
			);
		}

		fs.mkdirSync( path.join( root, 'wp-content/plugins' ) );
		fs.symlinkSync(
			path.join( fixtureDirectory, 'plugin' ),
			path.join( root, 'wp-content/plugins/linked' ),
			'junction'
		);

		const port = await getAvailablePort();
		baseUrl = `http://127.0.0.1:${ port }`;
		server = spawn( phpBinaryPath, [ '-S', `127.0.0.1:${ port }`, routerPath ], {
			cwd: root,
			stdio: 'ignore',
			env: {
				...process.env,
				STUDIO_PHPMYADMIN_PATH: path.join( fixtureDirectory, 'phpmyadmin' ),
				STUDIO_PHPMYADMIN_SUPPORTED: '0',
				STUDIO_SITE_HOST: 'my-site.test',
			},
		} );
		await waitForServer( baseUrl );
	} );

	afterAll( () => {
		server.kill();
		fs.rmSync( fixtureDirectory, { recursive: true, force: true } );
	} );

	it.each( [ 'max-age=0', 'no-cache' ] )(
		'shows PHP edits on the first page reload (%s) and keeps normal requests cached',
		async ( cacheControl ) => {
			const url = `/edit-${ cacheControl }.php`;
			const file = path.join( root, url );
			const page = { accept: 'text/html,application/xhtml+xml' };
			fs.writeFileSync( file, '<?php echo "before";' );
			// OPcache skips files modified in the last two seconds.
			const older = new Date( Date.now() - 60_000 );
			fs.utimesSync( file, older, older );
			expect( ( await request( url, page ) ).body ).toBe( 'before' );

			fs.writeFileSync( file, '<?php echo "after ", ini_get( "opcache.revalidate_freq" );' );
			const reload = { ...page, 'cache-control': cacheControl };
			expect( ( await request( url, reload ) ).body ).toBe( 'after 0' );
			expect( ( await request( url, page ) ).body ).toBe( 'after 2' );
			expect( ( await request( url, { ...reload, accept: 'application/json' } ) ).body ).toBe(
				'after 2'
			);
		}
	);

	it.each( [
		'/phpmyadmin',
		'/phpmyadmin/',
		'/phpmyadmin/index.php',
		'/phpmyadmin/themes/dot.gif',
	] )( 'explains unsupported phpMyAdmin before loading SQLite: %s', async ( requestPath ) => {
		const response = await request( requestPath );
		expect( response.status ).toBe( 403 );
		expect( response.body ).toBe(
			'Studio’s phpMyAdmin supports SQLite only. Use a separate database client for external MySQL.'
		);
	} );

	it.each( [ '/logo+large.gif', '/logo%2Blarge.gif', '/logo%2Blarge.gif?cache=1' ] )(
		'serves literal and encoded plus signs without changing asset bytes: %s',
		async ( requestPath ) => {
			const response = await request( requestPath );

			expect( response ).toEqual( { status: 200, body: assetContents } );
		}
	);

	it( 'serves percent-encoded spaces', async () => {
		expect( await request( '/asset%20with%20spaces.gif' ) ).toEqual( {
			status: 200,
			body: 'space asset bytes',
		} );
	} );

	it( 'does not serve files outside the document root through an encoded traversal path', async () => {
		const response = await request( '/..%2Fsecret.txt' );

		expect( response.body ).not.toBe( 'must not be served' );
		expect( response.status ).not.toBe( 200 );
	} );

	it.each( [
		'/wp-content/database/.ht.sqlite',
		'/wp-content/database/backup.sqlite',
		'/WP-CONTENT/DATABASE/backup.sqlite',
		'/wp-content/plugins/linked/.git/config',
	] )( 'does not serve dotfiles or the database directory: %s', async ( requestPath ) => {
		expect( ( await request( requestPath ) ).status ).toBe( 404 );
	} );

	it.each( [ 'rebind.attacker.example:8881', 'rebind.attacker.example', 'studio.local' ] )(
		'refuses a Host that is not this computer or the site: %s',
		async ( host ) => {
			for ( const requestPath of [ '/', '/phpmyadmin/index.php', '/.well-known/security.txt' ] ) {
				expect( await request( requestPath, { host } ) ).toEqual( {
					status: 403,
					body: 'This site answers only on localhost or its own domain.',
				} );
			}
		}
	);

	it.each( [ 'localhost:8881', '127.0.0.1:8881', '[::1]:8881', 'LOCALHOST', 'My-Site.test:443' ] )(
		'answers on localhost names and the site host: %s',
		async ( host ) => {
			expect( await request( '/.well-known/security.txt', { host } ) ).toEqual( {
				status: 200,
				body: '.well-known/security.txt',
			} );
		}
	);

	it( 'serves .well-known files', async () => {
		expect( await request( '/.well-known/security.txt' ) ).toEqual( {
			status: 200,
			body: '.well-known/security.txt',
		} );
	} );

	describe( 'missing image sizes', () => {
		const cache = () => path.join( root, 'wp-content/cache/studio-image-sizes/2024/05' );

		async function fetchImage( requestPath: string ) {
			const response = await fetch( `${ baseUrl }${ requestPath }` );
			const body = Buffer.from( await response.arrayBuffer() );
			return { status: response.status, type: response.headers.get( 'content-type' ), body };
		}

		it( 'makes a missing size from its original, in the cache rather than uploads', async () => {
			const response = await fetchImage( '/wp-content/uploads/2024/05/photo-10x10.png' );

			expect( response.status ).toBe( 200 );
			expect( response.type ).toBe( 'image/png' );
			// A PNG's width and height follow its signature and IHDR header.
			expect( [ response.body.readUInt32BE( 16 ), response.body.readUInt32BE( 20 ) ] ).toEqual( [
				10, 10,
			] );
			expect( fs.readFileSync( path.join( cache(), 'photo-10x10.png' ) ) ).toEqual( response.body );
			expect(
				fs.existsSync( path.join( root, 'wp-content/uploads/2024/05/photo-10x10.png' ) )
			).toBe( false );
		} );

		it( 'serves a size it made again from the cache', async () => {
			await fetchImage( '/wp-content/uploads/2024/05/photo-20x10.jpg' );
			const made = fs.statSync( path.join( cache(), 'photo-20x10.jpg' ) ).mtimeMs;

			const response = await fetchImage( '/wp-content/uploads/2024/05/photo-20x10.jpg' );

			expect( response ).toMatchObject( { status: 200, type: 'image/jpeg' } );
			expect( fs.statSync( path.join( cache(), 'photo-20x10.jpg' ) ).mtimeMs ).toBe( made );
		} );

		it( 'makes sizes of a large upload from its scaled copy', async () => {
			expect( await fetchImage( '/wp-content/uploads/2024/05/large-20x10.png' ) ).toMatchObject( {
				status: 200,
				type: 'image/png',
			} );
		} );

		it.each( orientations )(
			'turns a photo with EXIF orientation %i upright before resizing it',
			async ( orientation ) => {
				const [ width, height ] = uprightSize( orientation );
				const response = await fetchImage(
					`/wp-content/uploads/2024/05/turned-${ orientation }-${ width }x${ height }.jpg`
				);

				expect( response ).toMatchObject( { status: 200, type: 'image/jpeg' } );
				expect( cornerColors( response.body ) ).toEqual( uprightCorners[ orientation ] );
			}
		);

		describe.each( [ 'gd', 'imagick' ] )( 'with %s', ( extension ) => {
			function resize( orientation: number, width: number, height: number ) {
				const output = execFileSync( phpBinaryPath, [
					'-r',
					`if ( ! extension_loaded( '${ extension }' ) ) { exit( 3 ); }
					require ${ JSON.stringify(
						path.resolve( import.meta.dirname, '../../php/missing-image-size.php' )
					) };
					$data = studio_resize_image_with_${ extension }(
						${ JSON.stringify( path.join( root, `wp-content/uploads/2024/05/turned-${ orientation }.jpg` ) ) },
						${ width }, ${ height }, 'jpeg'
					);
					echo null === $data ? '' : base64_encode( $data );`,
				] ).toString();
				return output ? Buffer.from( output, 'base64' ) : null;
			}

			function isLoaded() {
				try {
					execFileSync( phpBinaryPath, [
						'-r',
						`exit( extension_loaded( '${ extension }' ) ? 0 : 3 );`,
					] );
					return true;
				} catch {
					return false;
				}
			}

			// A square keeps the middle of the upright photo, so its corners are still one quadrant each.
			const sizes: Record< string, ( orientation: number ) => [ number, number ] > = {
				'at full size': uprightSize,
				'at half size': ( orientation ) => {
					const [ width, height ] = uprightSize( orientation );
					return [ width / 2, height / 2 ];
				},
				'cropped to a square': () => [ 20, 20 ],
			};

			it.for(
				orientations.flatMap( ( orientation ) =>
					Object.keys( sizes ).map( ( size ) => [ orientation, size ] as const )
				)
			)( 'turns EXIF orientation %i upright %s', ( [ orientation, size ], context ) => {
				if ( ! isLoaded() ) {
					context.skip();
				}
				const image = resize( orientation, ...sizes[ size ]( orientation ) );

				expect( image ).not.toBeNull();
				expect( cornerColors( image as Buffer ) ).toEqual( uprightCorners[ orientation ] );
			} );

			it( 'measures a sideways photo upright when refusing to upscale', ( context ) => {
				if ( ! isLoaded() ) {
					context.skip();
				}
				// Stored 40×20, so 30×20 would fit as stored, but not once it's turned to 20×40.
				expect( resize( 6, 30, 20 ) ).toBeNull();
			} );
		} );

		it.each( [
			[ 'larger than the original', '/wp-content/uploads/2024/05/photo-80x40.png' ],
			[ 'without an original', '/wp-content/uploads/2024/05/missing-10x10.png' ],
			[ 'outside uploads', '/wp-content/uploads/..%2Foutside-10x10.png' ],
		] )( 'leaves a size %s to WordPress', async ( _, requestPath ) => {
			expect( ( await fetchImage( requestPath ) ).status ).toBe( 404 );
		} );
	} );
} );
