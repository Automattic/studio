import path from 'path';
import { ImportEvents, ImporterEvents } from '@studio/common/lib/import-export-events';
import { describe, it, expect, vi } from 'vitest';
import { LoggerError } from 'cli/logger';
import { ImportExportEventEmitter } from '../../events';
import { BackupHandlerFactory } from '../handlers/backup-handler-factory';
import { DEFAULT_IMPORTER_OPTIONS, getImporter } from '../import-manager';
import { JetpackValidator } from '../validators/jetpack-validator';
import { LocalValidator } from '../validators/local-validator';
import { WpressValidator } from '../validators/wpress-validator';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { BackupContents } from '../types';
import type { Validator } from '../validators/validator';
import type { ImporterResult } from '../importers/importer';

vi.mock( '../handlers/backup-handler-factory', () => ( {
	BackupHandlerFactory: { create: vi.fn() },
} ) );

describe( 'BackupImporter', () => {
	const site = { id: 'site-1', path: '/test/site' } as ConfigSite;

	class MockBackupHandler extends ImportExportEventEmitter {
		constructor( private extractError: Error ) {
			super();
		}
		listFiles = vi.fn( async () => [ 'backup.sql' ] );
		extractFiles = vi.fn( async () => {
			throw this.extractError;
		} );
	}

	function importerWithExtractError( extractError: Error, files = [ 'backup.sql' ] ) {
		const handler = new MockBackupHandler( extractError );
		handler.listFiles.mockResolvedValue( files );
		vi.mocked( BackupHandlerFactory.create ).mockReturnValue( handler as never );
		return {
			handler,
			importer: getImporter(
				{ path: '/tmp/backup.zip', type: 'application/zip' },
				DEFAULT_IMPORTER_OPTIONS
			),
		};
	}

	it( 'wraps extraction failures in a LoggerError coded extract', async () => {
		const command = importerWithExtractError(
			new Error( 'unexpected end of file' )
		).importer.import( site );

		await expect( command ).rejects.toThrow( LoggerError );
		await expect( command ).rejects.toMatchObject( {
			code: 'extract',
			message: 'Failed to extract backup: unexpected end of file',
		} );
	} );

	it( 'keeps a more specific code already carried by the extraction error', async () => {
		const command = importerWithExtractError(
			new LoggerError(
				'Input file at location "/tmp/backup.zip" could not be found.',
				undefined,
				'file_not_found'
			)
		).importer.import( site );

		await expect( command ).rejects.toMatchObject( { code: 'file_not_found' } );
	} );

	it.each( [
		[ 'sql/wp_wffilemods.sql', 'sql/wp_wfFileMods.sql' ],
		[ 'app/sql/wp_wffilemods.sql', 'app/sql/wp_wfFileMods.sql' ],
		[ 'sql/wp_posts.sql', 'SQL/wp_posts.sql' ],
		[ 'sql/wp_posts.sql', './sql/wp_POSTS.sql' ],
		[ 'sql/wp_posts.sql', 'sql/wp_posts.SQL' ],
		[ 'sql/wp_posts.sql', 'sql\\wp_POSTS.sql' ],
	] )( 'rejects conflicting SQL files %s and %s before extraction', async ( first, second ) => {
		const { handler, importer } = importerWithExtractError( new Error( 'extraction reached' ), [
			first,
			second,
		] );
		const validationComplete = vi.fn();
		const importStart = vi.fn();
		importer.on( ImportEvents.IMPORT_VALIDATION_COMPLETE, validationComplete );
		importer.on( ImportEvents.IMPORT_START, importStart );

		const command = importer.import( site );
		await expect( command ).rejects.toMatchObject( { code: 'sql_file_name_conflict' } );
		await expect( command ).rejects.toThrow( first );
		await expect( command ).rejects.toThrow( second );
		expect( handler.extractFiles ).not.toHaveBeenCalled();
		expect( validationComplete ).not.toHaveBeenCalled();
		expect( importStart ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'sql/wp_posts.sql', 'sql/wp_postmeta.sql' ],
		[ 'sql/wp_posts.sql', 'sql/other/wp_posts.sql' ],
		[ 'sql/wp_posts.sql', 'sql/wp_posts.sql' ],
		[ 'sql/wp_posts.sql', 'wp-content/uploads/Photo.jpg', 'wp-content/uploads/photo.jpg' ],
	] )( 'continues to extraction for a non-conflicting manifest %j', async ( ...files ) => {
		const { handler, importer } = importerWithExtractError(
			new Error( 'extraction reached' ),
			files
		);

		await expect( importer.import( site ) ).rejects.toThrow( 'extraction reached' );
		expect( handler.extractFiles ).toHaveBeenCalledOnce();
	} );

	class SuccessfulBackupHandler extends ImportExportEventEmitter {
		constructor( private files: string[] ) {
			super();
		}
		listFiles = vi.fn( async () => this.files );
		extractFiles = vi.fn( async () => undefined );
	}

	class RecordingJetpackImporter extends ImportExportEventEmitter {
		constructor( private backup: BackupContents ) {
			super();
		}
		async import(): Promise< ImporterResult > {
			this.emit( ImporterEvents.IMPORT_START, 'jetpack' );
			this.emit( ImporterEvents.IMPORT_COMPLETE, 'jetpack' );
			return {
				extractionDirectory: this.backup.extractionDirectory,
				sqlFiles: this.backup.sqlFiles,
				wpContentFiles: this.backup.wpContentFiles,
				wpContentDirectory: this.backup.wpContentDirectory,
				wpConfig: this.backup.wpConfig,
			};
		}
	}

	function importerForFiles( files: string[], validator: Validator = new JetpackValidator() ) {
		const handler = new SuccessfulBackupHandler( files );
		vi.mocked( BackupHandlerFactory.create ).mockReturnValue( handler as never );
		return getImporter( { path: '/tmp/backup.zip', type: 'application/zip' }, [
			{ validator, importer: RecordingJetpackImporter },
		] );
	}

	it( 'warns when a Jetpack archive has a root-level .sql file that will not be imported', async () => {
		const importer = importerForFiles( [ 'db.sql', 'wp-content/plugins/hello.php' ] );
		const warning = vi.fn();
		importer.on( ImporterEvents.IMPORT_WARNING, warning );

		const result = await importer.import( site );

		expect( result.sqlFiles ).toEqual( [] );
		expect( warning ).toHaveBeenCalledWith(
			'Files imported. Database skipped: move db.sql into sql/'
		);
	} );

	it( 'does not warn when the database dump is inside sql/', async () => {
		const importer = importerForFiles( [ 'sql/db.sql', 'wp-content/plugins/hello.php' ] );
		const warning = vi.fn();
		importer.on( ImporterEvents.IMPORT_WARNING, warning );

		const result = await importer.import( site );

		expect( result.sqlFiles ).toHaveLength( 1 );
		expect( warning ).not.toHaveBeenCalled();
	} );

	it.each( [
		{
			format: 'Local',
			validator: new LocalValidator(),
			files: [ 'app/sql/local.sql', 'app/public/old.sql', 'app/public/wp-content/themes/a.php' ],
		},
		{
			format: 'All-in-One WP Migration',
			validator: new WpressValidator(),
			files: [ 'database.sql', 'package.json', path.join( 'plugins', 'a.php' ), 'old.sql' ],
		},
	] )( 'does not send people to sql/ for a $format backup', async ( { validator, files } ) => {
		const importer = importerForFiles( files, validator );
		const warning = vi.fn();
		importer.on( ImporterEvents.IMPORT_WARNING, warning );

		await importer.import( site );

		expect( warning ).not.toHaveBeenCalled();
	} );
} );
