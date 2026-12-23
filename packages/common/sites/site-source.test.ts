import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import yauzl from 'yauzl';
import { readSiteSource } from './site-source';

const backupPath = path.resolve(
	import.meta.dirname,
	'../../../test-fixtures/backups/local-backup.zip'
);

let folder: string;
beforeEach( async () => {
	folder = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-site-source-test-' ) );
} );
afterEach( async () => {
	vi.restoreAllMocks();
	await fs.rm( folder, { recursive: true, force: true } );
} );

describe( 'readSiteSource', () => {
	it( 'recognizes WordPress in place even when it contains a blueprint.json', async () => {
		await fs.mkdir( path.join( folder, 'wp-content' ) );
		await fs.mkdir( path.join( folder, 'wp-includes' ) );
		await fs.writeFile( path.join( folder, 'wp-load.php' ), 'existing site' );
		await fs.writeFile( path.join( folder, 'blueprint.json' ), '{}' );
		expect( await readSiteSource( folder ) ).toEqual( {
			path: folder,
			name: path.basename( folder ),
			isEmpty: false,
			isWordPress: true,
		} );
		expect( await fs.readFile( path.join( folder, 'wp-load.php' ), 'utf8' ) ).toBe(
			'existing site'
		);
	} );
	it( 'recognizes a Blueprint file and a Blueprint folder', async () => {
		const source = path.join( folder, 'blueprint.json' );
		await fs.writeFile( source, '{"steps":[]}' );
		for ( const selected of [ source, folder ] ) {
			expect( await readSiteSource( selected ) ).toMatchObject( {
				blueprint: { steps: [] },
				isWordPress: false,
			} );
		}
	} );
	it.each( [ 'backup.wpress', 'export.xml', 'backup.tar.gz' ] )(
		'returns the original file path for %s',
		async ( name ) => {
			const source = path.join( folder, name );
			await fs.writeFile( source, 'source' );
			expect( await readSiteSource( source ) ).toMatchObject( {
				file: { name, path: source },
				isWordPress: false,
			} );
		}
	);
	it( 'identifies a backup from the ZIP directory without reading the whole file or extracting entries', async () => {
		const readFile = vi.spyOn( fs, 'readFile' );
		const openEntry = vi.spyOn( yauzl.ZipFile.prototype, 'openReadStream' );
		expect( await readSiteSource( backupPath ) ).toMatchObject( {
			file: { path: backupPath, name: 'local-backup.zip' },
		} );
		expect( readFile ).not.toHaveBeenCalled();
		expect( openEntry ).not.toHaveBeenCalled();
	} );
	it.each( [
		{ encoding: 'encrypted', offset: 8, value: 1 },
		{ encoding: 'BZIP2-compressed', offset: 10, value: 12 },
	] )( 'rejects $encoding backup entries without extracting them', async ( { offset, value } ) => {
		const source = path.join( folder, 'unsupported.zip' );
		const zip = await fs.readFile( backupPath );
		// Change the flags or compression method in the last central directory entry.
		zip.writeUInt16LE( value, zip.lastIndexOf( 'PK\x01\x02' ) + offset );
		await fs.writeFile( source, zip );
		const openEntry = vi.spyOn( yauzl.ZipFile.prototype, 'openReadStream' );
		await expect( readSiteSource( source ) ).rejects.toThrow( 'This ZIP could not be read' );
		expect( openEntry ).not.toHaveBeenCalled();
	} );
	// Writing past EOF can allocate the whole gap on Windows.
	it.skipIf( process.platform === 'win32' )( 'opens a ZIP larger than 2 GiB', async () => {
		const source = path.join( folder, 'large.zip' );
		// Move the central directory past 2 GiB, leaving the file data and its offsets in place.
		const zip = await fs.readFile( backupPath );
		const offsetField = zip.lastIndexOf( 'PK\x05\x06' ) + 16;
		const directory = zip.readUInt32LE( offsetField );
		zip.writeUInt32LE( 2 ** 31, offsetField );
		await using file = await fs.open( source, 'w' );
		await file.write( zip.subarray( 0, directory ) );
		await file.write( zip.subarray( directory ), 0, zip.length - directory, 2 ** 31 );

		expect( await readSiteSource( source ) ).toMatchObject( {
			file: { path: source, name: 'large.zip' },
		} );
	} );
	it( 'does not mistake a broken ZIP for a backup', async () => {
		const source = path.join( folder, 'broken.zip' );
		await fs.writeFile( source, 'PK truncated' );
		await expect( readSiteSource( source ) ).rejects.toThrow( 'This ZIP could not be read' );
	} );
	it( 'reports malformed Blueprints and unsupported files', async () => {
		const source = path.join( folder, 'blueprint.json' );
		await fs.writeFile( source, 'broken' );
		await expect( readSiteSource( source ) ).rejects.toThrow( 'valid JSON' );
		const other = path.join( folder, 'other.txt' );
		await fs.writeFile( other, 'text' );
		await expect( readSiteSource( other ) ).rejects.toThrow( 'Choose a blueprint' );
	} );
	it( 'recognizes a folder of static HTML as a static site', async () => {
		await fs.writeFile( path.join( folder, 'index.HTML' ), '<h1>Bakery</h1>' );
		expect( await readSiteSource( folder ) ).toMatchObject( {
			path: folder,
			isEmpty: false,
			isWordPress: false,
			isStaticSite: true,
		} );
	} );
	it( 'does not treat a folder without HTML as a static site', async () => {
		await fs.writeFile( path.join( folder, 'notes.txt' ), 'text' );
		const source = await readSiteSource( folder );
		expect( source ).toMatchObject( { isEmpty: false, isWordPress: false } );
		expect( source ).not.toHaveProperty( 'isStaticSite' );
	} );
} );
