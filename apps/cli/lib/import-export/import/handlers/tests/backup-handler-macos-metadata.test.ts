/**
 * @vitest-environment node
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ZipArchive } from 'archiver';
import * as tar from 'tar';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JetpackValidator } from '../../validators/jetpack-validator';
import { LocalValidator } from '../../validators/local-validator';
import { BackupHandlerTarGz } from '../backup-handler-tar-gz';
import { BackupHandlerZip } from '../backup-handler-zip';

const BACKUP_FILES: Record< string, string > = {
	'sql/db.sql': '-- valid dump\nCREATE TABLE wp_options (option_id bigint);\n',
	'sql/._db.sql': '\x00\x05\x16\x07AppleDouble metadata',
	'wp-content/uploads/photo.jpg': 'photo',
	'wp-content/uploads/._photo.jpg': 'appledouble',
	'wp-content/.DS_Store': 'finder',
	'__MACOSX/sql/._db.sql': 'macosx',
	'app/sql/local.sql': '-- local dump\n',
	'app/sql/._local.sql': 'appledouble',
	'app/public/wp-content/uploads/photo.jpg': 'photo',
};

async function writeTar( tarPath: string, files: Record< string, string > ): Promise< void > {
	const sourceDirectory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-tar-src-' ) );
	try {
		for ( const [ name, content ] of Object.entries( files ) ) {
			const filePath = path.join( sourceDirectory, name );
			fs.mkdirSync( path.dirname( filePath ), { recursive: true } );
			fs.writeFileSync( filePath, content );
		}
		await tar.create(
			{ file: tarPath, cwd: sourceDirectory },
			Object.keys( files ).map( ( name ) => name.split( path.sep ).join( '/' ) )
		);
	} finally {
		fs.rmSync( sourceDirectory, { recursive: true, force: true } );
	}
}

async function writeZip( zipPath: string, files: Record< string, string > ): Promise< void > {
	const archive = new ZipArchive();
	const output = fs.createWriteStream( zipPath );
	const closed = new Promise< void >( ( resolve, reject ) => {
		output.on( 'close', () => resolve() );
		output.on( 'error', reject );
	} );
	archive.pipe( output );
	for ( const [ name, content ] of Object.entries( files ) ) {
		archive.append( content, { name } );
	}
	await archive.finalize();
	await closed;
}

function listExtractedFiles( directory: string ): string[] {
	const files: string[] = [];
	const walk = ( current: string ) => {
		for ( const entry of fs.readdirSync( current, { withFileTypes: true } ) ) {
			const fullPath = path.join( current, entry.name );
			if ( entry.isDirectory() ) {
				walk( fullPath );
			} else {
				files.push( path.relative( directory, fullPath ).split( path.sep ).join( '/' ) );
			}
		}
	};
	walk( directory );
	return files.sort();
}

describe( 'macOS metadata in backup archives', () => {
	let temporaryDirectory: string;

	beforeEach( () => {
		temporaryDirectory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-macos-metadata-' ) );
	} );

	afterEach( () => {
		fs.rmSync( temporaryDirectory, { recursive: true, force: true } );
	} );

	it.each( [
		{
			format: 'tar',
			archiveName: 'backup.tar',
			type: 'application/x-tar',
			writeArchive: writeTar,
			Handler: BackupHandlerTarGz,
		},
		{
			format: 'zip',
			archiveName: 'backup.zip',
			type: 'application/zip',
			writeArchive: writeZip,
			Handler: BackupHandlerZip,
		},
	] as const )(
		'skips ._* and __MACOSX entries when listing and extracting a $format archive',
		async ( { archiveName, type, writeArchive, Handler } ) => {
			const archivePath = path.join( temporaryDirectory, archiveName );
			await writeArchive( archivePath, BACKUP_FILES );

			const handler = new Handler();
			const listed = ( await handler.listFiles( { path: archivePath, type } ) )
				.filter( ( file ) => ! file.endsWith( '/' ) )
				.sort();

			expect( listed ).toEqual( [
				'app/public/wp-content/uploads/photo.jpg',
				'app/sql/local.sql',
				'sql/db.sql',
				'wp-content/uploads/photo.jpg',
			] );

			const extractionDirectory = path.join( temporaryDirectory, 'extracted' );
			fs.mkdirSync( extractionDirectory );
			await handler.extractFiles( { path: archivePath, type }, extractionDirectory );

			expect( listExtractedFiles( extractionDirectory ) ).toEqual( [
				'app/public/wp-content/uploads/photo.jpg',
				'app/sql/local.sql',
				'sql/db.sql',
				'wp-content/uploads/photo.jpg',
			] );

			const jetpack = new JetpackValidator().parseBackupContents( listed, extractionDirectory );
			expect( jetpack.sqlFiles.map( ( file ) => path.basename( file ) ) ).toEqual( [ 'db.sql' ] );

			const local = new LocalValidator().parseBackupContents( listed, extractionDirectory );
			expect( local.sqlFiles.map( ( file ) => path.basename( file ) ) ).toEqual( [ 'local.sql' ] );
		}
	);
} );
