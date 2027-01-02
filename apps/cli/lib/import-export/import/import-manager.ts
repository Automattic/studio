import fs from 'fs';
import os from 'os';
import path from 'path';
import {
	BackupExtractEvents,
	ImporterEvents,
	ValidatorEvents,
} from '@studio/common/lib/import-export-events';
import { __, sprintf } from '@wordpress/i18n';
import { LoggerError } from 'cli/logger';
import { ImportExportEventEmitter } from '../events';
import { BackupHandlerFactory } from './handlers/backup-handler-factory';
import {
	Importer,
	ImporterResult,
	JetpackImporter,
	LocalImporter,
	PlaygroundImporter,
	SQLImporter,
	WpressImporter,
} from './importers/importer';
import { WxrImporter } from './importers/wxr-importer';
import { findUnimportedSqlFiles, getSkippedSqlWarning } from './skipped-sql-files';
import { BackupArchiveInfo, BackupContents, NewImporter } from './types';
import { JetpackValidator } from './validators/jetpack-validator';
import { LocalValidator } from './validators/local-validator';
import { PlaygroundValidator } from './validators/playground-validator';
import { SqlValidator } from './validators/sql-validator';
import { Validator } from './validators/validator';
import { WpressValidator } from './validators/wpress-validator';
import { XmlValidator } from './validators/xml-validator';
import type { ConfigSite } from '@studio/common/lib/config/schema';

interface ImporterOption {
	validator: Validator;
	importer: NewImporter;
}

function validateSqlFileNames( files: string[] ): void {
	const sqlFiles = new Map< string, { normalized: string; original: string } >();
	for ( const file of files ) {
		const normalized = path.posix.normalize( file.replace( /\\/g, '/' ) );
		const key = normalized.toLowerCase();
		if ( ! key.endsWith( '.sql' ) ) {
			continue;
		}
		const previous = sqlFiles.get( key );
		if ( previous && previous.normalized !== normalized ) {
			throw new LoggerError(
				sprintf(
					/* translators: %1$s and %2$s are conflicting SQL file paths in a backup. */
					__(
						'This backup contains SQL files whose names differ only by letter case: "%1$s" and "%2$s". Resolve the conflicting names on the source site, then create a new backup and try again.'
					),
					previous.original,
					file
				),
				undefined,
				'sql_file_name_conflict'
			);
		}
		sqlFiles.set( key, { normalized, original: file } );
	}
}

function selectImporter(
	allFiles: string[],
	extractionDirectory: string,
	options: ImporterOption[]
): { importer: Importer; validator: Validator; backupContents: BackupContents } | null {
	for ( const { validator, importer } of options ) {
		if ( validator.canHandle( allFiles ) ) {
			const backupContents = validator.parseBackupContents( allFiles, extractionDirectory );
			return { importer: new importer( backupContents ), validator, backupContents };
		}
	}
	return null;
}

class BackupImporter extends ImportExportEventEmitter implements Importer {
	constructor(
		private backupFile: BackupArchiveInfo,
		private importerOptions: ImporterOption[]
	) {
		super();
	}

	async import( site: ConfigSite ): Promise< ImporterResult > {
		const backupHandler = BackupHandlerFactory.create( this.backupFile );
		if ( ! backupHandler ) {
			throw new LoggerError(
				__( 'No suitable backup handler found for the provided backup file' ),
				undefined,
				'no_backup_handler'
			);
		}

		const extractionDirectory = await fs.promises.mkdtemp(
			path.join( os.tmpdir(), 'studio_backup' )
		);

		try {
			const fileList = await backupHandler.listFiles( this.backupFile );
			this.emit( ValidatorEvents.IMPORT_VALIDATION_START );
			validateSqlFileNames( fileList );
			const selected = selectImporter( fileList, extractionDirectory, this.importerOptions );

			if ( ! selected ) {
				throw new LoggerError(
					__( 'No suitable importer found for the provided backup contents' ),
					undefined,
					'no_importer_found'
				);
			}
			const { importer, validator, backupContents } = selected;
			this.emit( ValidatorEvents.IMPORT_VALIDATION_COMPLETE );

			// Only this format keeps its dumps in `sql/`; the others can't be read without their database.
			const skippedSqlFiles =
				validator instanceof JetpackValidator
					? findUnimportedSqlFiles( fileList, backupContents )
					: [];

			for ( const eventName of Object.values( BackupExtractEvents ) ) {
				backupHandler.on( eventName, ( data ) => this.emit( eventName, data ) );
			}

			for ( const eventName of Object.values( ImporterEvents ) ) {
				importer.on( eventName, ( data ) => this.emit( eventName, data ) );
			}

			try {
				await backupHandler.extractFiles( this.backupFile, extractionDirectory );
			} catch ( error ) {
				// Tag extraction failures for analytics at the single funnel every backup handler
				// passes through, so the `extract` code is attached in both IPC and logger modes.
				// Errors that already carry a code (e.g. the wpress handler's `file_not_found`)
				// keep their more specific one.
				if ( error instanceof LoggerError && error.code ) {
					throw error;
				}
				throw new LoggerError( __( 'Failed to extract backup' ), error, 'extract' );
			}

			const result = await importer.import( site );
			if ( skippedSqlFiles.length ) {
				this.emit(
					ImporterEvents.IMPORT_WARNING,
					getSkippedSqlWarning( skippedSqlFiles, result.sqlFiles.length )
				);
			}
			return result;
		} finally {
			await fs.promises.rm( extractionDirectory, { recursive: true } );
		}
	}
}

export function getImporter( backupFile: BackupArchiveInfo, options: ImporterOption[] ): Importer {
	return new BackupImporter( backupFile, options );
}

export const DEFAULT_IMPORTER_OPTIONS: ImporterOption[] = [
	{ validator: new PlaygroundValidator(), importer: PlaygroundImporter },
	{ validator: new JetpackValidator(), importer: JetpackImporter },
	{ validator: new LocalValidator(), importer: LocalImporter },
	{ validator: new SqlValidator(), importer: SQLImporter },
	{ validator: new XmlValidator(), importer: WxrImporter },
	{ validator: new WpressValidator(), importer: WpressImporter },
];
