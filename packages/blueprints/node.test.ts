import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadBlueprint } from './download';
import { openBlueprint } from './node';

vi.mock( './download', () => ( { downloadBlueprint: vi.fn() } ) );

// formwork/blueprint.json ({ "landingPage": "/formwork" }) and formwork/content.xml.
const BUNDLE = Buffer.from(
	'UEsDBAoAAAAAAFpFbF0AAAAAAAAAAAAAAAAJAAAAZm9ybXdvcmsvUEsDBAoAAAAAAFpFbF3OS9pxGwAAABsAAAAXAAAAZm9ybXdvcmsvYmx1ZXByaW50Lmpzb257ImxhbmRpbmdQYWdlIjoiL2Zvcm13b3JrIn1QSwMECgAAAAAAWkVsXWcpKL0GAAAABgAAABQAAABmb3Jtd29yay9jb250ZW50LnhtbDxyc3MvPlBLAQIeAwoAAAAAAFpFbF0AAAAAAAAAAAAAAAAJAAAAAAAAAAAAEADtQQAAAABmb3Jtd29yay9QSwECHgMKAAAAAABaRWxdzkvacRsAAAAbAAAAFwAAAAAAAAABAAAApIEnAAAAZm9ybXdvcmsvYmx1ZXByaW50Lmpzb25QSwECHgMKAAAAAABaRWxdZykovQYAAAAGAAAAFAAAAAAAAAABAAAApIF3AAAAZm9ybXdvcmsvY29udGVudC54bWxQSwUGAAAAAAMAAwC+AAAArwAAAAAA',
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

function serve( body: Buffer | string ) {
	vi.mocked( downloadBlueprint ).mockResolvedValue( Buffer.from( body ) );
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
	it.each( [ 'bytes', 'entries' ] )(
		'rejects bundles exceeding the %s limit',
		async ( limit ) => {
			const zipPath = path.join( directory, 'oversized.zip' );
			const archive = new ZipArchive( { zlib: { level: 9 } } );
			const output = createWriteStream( zipPath );
			const complete = finished( output );
			archive.pipe( output );
			archive.append( '{"landingPage":"/shop"}', { name: 'blueprint.json' } );
			if ( limit === 'bytes' ) {
				archive.append(
					Readable.from(
						( async function* () {
							for ( let i = 0; i < 201; i++ ) yield Buffer.alloc( 1024 * 1024 );
						} )()
					),
					{ name: 'content.xml' }
				);
			} else {
				for ( let i = 0; i < 10000; i++ ) archive.append( '', { name: `files/${ i }` } );
			}
			await archive.finalize();
			await complete;
			await expect( openBlueprint( zipPath ) ).rejects.toThrow( 'This ZIP could not be read' );
		},
		30000
	);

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

	it( 'opens a Library slug or entry, preferring its bundle', async () => {
		serve( BUNDLE );
		await expectBundle( { ...library, bundleUrl: 'https://example.com/formwork.zip' } );

		vi.spyOn( globalThis, 'fetch' ).mockResolvedValue(
			new Response( JSON.stringify( { blueprints: [ { ...library, playground_url: '' } ] } ) )
		);
		await using opened = await openBlueprint( 'formwork' );
		expect( opened.blueprint ).toEqual( { landingPage: '/library-copy' } );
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
