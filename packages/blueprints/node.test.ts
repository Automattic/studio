import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openBlueprint, readBlueprintPreview } from './node';

// formwork/blueprint.json ({ "landingPage": "/formwork" }) and formwork/content.xml.
const BUNDLE = Buffer.from(
	'UEsDBAoAAAAAAFpFbF0AAAAAAAAAAAAAAAAJAAAAZm9ybXdvcmsvUEsDBAoAAAAAAFpFbF3OS9pxGwAAABsAAAAXAAAAZm9ybXdvcmsvYmx1ZXByaW50Lmpzb257ImxhbmRpbmdQYWdlIjoiL2Zvcm13b3JrIn1QSwMECgAAAAAAWkVsXWcpKL0GAAAABgAAABQAAABmb3Jtd29yay9jb250ZW50LnhtbDxyc3MvPlBLAQIeAwoAAAAAAFpFbF0AAAAAAAAAAAAAAAAJAAAAAAAAAAAAEADtQQAAAABmb3Jtd29yay9QSwECHgMKAAAAAABaRWxdzkvacRsAAAAbAAAAFwAAAAAAAAABAAAApIEnAAAAZm9ybXdvcmsvYmx1ZXByaW50Lmpzb25QSwECHgMKAAAAAABaRWxdZykovQYAAAAGAAAAFAAAAAAAAAABAAAApIF3AAAAZm9ybXdvcmsvY29udGVudC54bWxQSwUGAAAAAAMAAwC+AAAArwAAAAAA',
	'base64'
);
// A deflated blueprint.json of 5,022 bytes in a 175-byte zip.
const DEFLATED_BUNDLE = Buffer.from(
	'UEsDBBQAAAAIADpdlV0MHD+XMQAAAJ4TAAAOAAAAYmx1ZXByaW50Lmpzb27twEEJwCAUANAq4xfYfSlWwTH5CGIBsbspvL03o5fxt5FvyRpP3F/LuAAAAACA49YGUEsBAhQAFAAAAAgAOl2VXQwcP5cxAAAAnhMAAA4AAAAAAAAAAAAAAAAAAAAAAGJsdWVwcmludC5qc29uUEsFBgAAAAABAAEAPAAAAF0AAAAAAA==',
	'base64'
);
const library = {
	slug: 'formwork',
	title: 'Formwork',
	excerpt: '',
	image: '',
	playgroundUrl: '',
	blueprint: { landingPage: '/library-copy' },
};

let directory: string;
beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-open-blueprint-test-' ) );
} );
afterEach( async () => {
	vi.restoreAllMocks();
	await fs.rm( directory, { recursive: true, force: true } );
} );

function serve( body: Buffer | string, ok = true ) {
	return vi.spyOn( globalThis, 'fetch' ).mockResolvedValue(
		new Response( typeof body === 'string' ? body : new Uint8Array( body ), {
			status: ok ? 200 : 404,
		} )
	);
}

async function expectBundle( source: Parameters< typeof openBlueprint >[ 0 ] ) {
	let blueprintPath: string;
	{
		await using opened = await openBlueprint( source );
		blueprintPath = opened.path;
		expect( opened.blueprint ).toEqual( { landingPage: '/formwork' } );
		expect( path.relative( path.dirname( path.dirname( blueprintPath ) ), blueprintPath ) ).toBe(
			path.join( 'formwork', 'blueprint.json' )
		);
		expect(
			await fs.readFile( path.join( path.dirname( blueprintPath ), 'content.xml' ), 'utf8' )
		).toBe( '<rss/>' );
	}
	await expect( fs.access( blueprintPath ) ).rejects.toThrow();
}

describe( 'openBlueprint', () => {
	it( 'opens a .json file and a folder in place', async () => {
		const filePath = path.join( directory, 'blueprint.json' );
		await fs.writeFile( filePath, '{"landingPage":"/shop"}' );

		for ( const source of [ filePath, directory ] ) {
			await using opened = await openBlueprint( source );
			expect( opened ).toMatchObject( { blueprint: { landingPage: '/shop' }, path: filePath } );
		}
		expect( await fs.readFile( filePath, 'utf8' ) ).toBe( '{"landingPage":"/shop"}' );
	} );

	it( 'unpacks a zip bundle and removes it once disposed', async () => {
		const zipPath = path.join( directory, 'formwork.zip' );
		await fs.writeFile( zipPath, BUNDLE );
		await expectBundle( zipPath );
	} );

	it( 'previews a nested Blueprint without unpacking its bundled files', async () => {
		const zipPath = path.join( directory, 'formwork.zip' );
		await fs.writeFile( zipPath, BUNDLE );
		await using opened = await openBlueprint( zipPath, { blueprintOnly: true } );
		expect( opened.blueprint ).toEqual( { landingPage: '/formwork' } );
		expect( await fs.readdir( path.dirname( opened.path ) ) ).toEqual( [ 'blueprint.json' ] );
	} );

	it( 'follows the volume’s case sensitivity for both preview and creation', async () => {
		const zipPath = path.join( directory, 'formwork.zip' );
		const mixedCase = BUNDLE.toString( 'latin1' ).replace( /blueprint\.json/g, 'Blueprint.json' );
		await fs.writeFile( zipPath, mixedCase, 'latin1' );

		const preview = await readBlueprintPreview( zipPath );
		if ( existsSync( path.join( directory, 'FORMWORK.ZIP' ) ) ) {
			await using opened = await openBlueprint( zipPath );
			expect( preview ).toEqual( opened.blueprint );
		} else {
			expect( preview ).toBeNull();
			await expect( openBlueprint( zipPath ) ).rejects.toThrow( 'No blueprint.json' );
		}
	} );

	it( 'opens a Blueprint or a bundle from a URL', async () => {
		serve( '{"landingPage":"/shop"}' );
		{
			await using opened = await openBlueprint( 'https://example.com/blueprint.json' );
			expect( opened.blueprint ).toEqual( { landingPage: '/shop' } );
			expect( JSON.parse( await fs.readFile( opened.path, 'utf8' ) ) ).toEqual( opened.blueprint );
		}
		serve( BUNDLE );
		await expectBundle( 'https://example.com/formwork.zip' );
	} );

	it( 'downloads a bundle the server names once, and again when its release changes', async () => {
		const cacheDirectory = path.join( directory, 'cache' );
		const url = 'https://example.com/?blueprint=7';
		let release = { name: 'formwork-v1.zip', body: BUNDLE };
		// A download the cache makes unnecessary is cancelled once its name is known.
		let cancelled = 0;
		vi.spyOn( globalThis, 'fetch' ).mockImplementation( async () => {
			const { name, body } = release;
			const stream = new ReadableStream( {
				start( controller ) {
					controller.enqueue( new Uint8Array( body ) );
					controller.close();
				},
				cancel() {
					cancelled++;
				},
			} );
			return new Response( stream, {
				headers: {
					'content-disposition': `attachment; filename="${ name }"`,
					'content-length': String( body.length ),
				},
			} );
		} );
		const open = async () => {
			await using opened = await openBlueprint( url, { cacheDirectory } );
			return opened.blueprint;
		};

		expect( await open() ).toEqual( { landingPage: '/formwork' } );
		expect( cancelled ).toBe( 0 );
		expect( await open() ).toEqual( { landingPage: '/formwork' } );
		expect( cancelled ).toBe( 1 );

		release = { name: 'formwork-v2.zip', body: Buffer.from( '{"landingPage":"/v2"}' ) };
		expect( await open() ).toEqual( { landingPage: '/v2' } );
		expect( cancelled ).toBe( 1 );
	} );

	it( 'opens a Library slug or entry, preferring its bundle', async () => {
		serve( BUNDLE );
		await expectBundle( { ...library, bundleUrl: 'https://example.com/formwork.zip' } );

		vi.spyOn( globalThis, 'fetch' ).mockResolvedValue(
			new Response( JSON.stringify( { blueprints: [ { ...library, playground_url: '' } ] } ) )
		);
		await using opened = await openBlueprint( 'formwork' );
		expect( opened.blueprint ).toEqual( { landingPage: '/library-copy' } );
	} );

	it( 'stops a download or an unpacked bundle past maxBytes, and when aborted', async () => {
		serve( '{"landingPage":"/shop"}'.padEnd( 2000 ) );
		await expect(
			openBlueprint( 'https://example.com/blueprint.json', { maxBytes: 1000 } )
		).rejects.toThrow( 'larger than' );
		serve( DEFLATED_BUNDLE );
		{
			await using opened = await openBlueprint( 'https://example.com/big.zip' );
			expect( opened.blueprint ).toEqual( { landingPage: '/big' } );
		}
		serve( DEFLATED_BUNDLE );
		await expect(
			openBlueprint( 'https://example.com/big.zip', { maxBytes: 1000, blueprintOnly: true } )
		).rejects.toThrow( 'This ZIP could not be read' );
		vi.spyOn( globalThis, 'fetch' ).mockImplementation( async ( _url, init ) => {
			init?.signal?.throwIfAborted();
			return new Response( '{}' );
		} );
		await expect(
			openBlueprint( 'https://example.com/blueprint.json', { signal: AbortSignal.abort() } )
		).rejects.toThrow( 'aborted' );
	} );

	it( 'reports a missing file, an unknown slug and an invalid Blueprint', async () => {
		await expect( openBlueprint( path.join( directory, 'missing.json' ) ) ).rejects.toThrow(
			'Blueprint file not found'
		);
		serve( JSON.stringify( { blueprints: [] } ) );
		await expect( openBlueprint( 'unknown' ) ).rejects.toThrow(
			'not a Blueprint file, URL or Library slug'
		);
		await fs.writeFile( path.join( directory, 'broken.zip' ), 'PK not really a zip' );
		await expect( openBlueprint( path.join( directory, 'broken.zip' ) ) ).rejects.toThrow(
			'This ZIP could not be read'
		);
		await fs.writeFile( path.join( directory, 'blueprint.json' ), '{"name":"package"}' );
		await expect( openBlueprint( directory ) ).rejects.toThrow( 'not a valid Blueprint property' );
	} );
} );
