import path from 'path';
import { __, _n, sprintf } from '@wordpress/i18n';
import { BackupContents } from './types';

function normalizeBackupPath( file: string ): string {
	return file.replace( /\\/g, '/' );
}

function importedBackupPaths( backup: BackupContents ): Set< string > {
	const imported = new Set< string >();
	for ( const fullPath of [ ...backup.sqlFiles, ...backup.wpContentFiles ] ) {
		imported.add( normalizeBackupPath( path.relative( backup.extractionDirectory, fullPath ) ) );
	}
	return imported;
}

/**
 * Database dumps in a Jetpack-style archive that won't be imported: only those in `sql/` are, so a
 * dump at the archive root is skipped. Files in `wp-content/` belong to the site, not its database.
 */
export function findUnimportedSqlFiles( fileList: string[], backup: BackupContents ): string[] {
	const imported = importedBackupPaths( backup );
	return fileList.filter( ( file ) => {
		const normalized = normalizeBackupPath( file );
		if ( normalized.endsWith( '/' ) || normalized.startsWith( 'wp-content/' ) ) {
			return false;
		}
		if ( ! normalized.toLowerCase().endsWith( '.sql' ) ) {
			return false;
		}
		return ! imported.has( normalized );
	} );
}

export function getSkippedSqlWarning(
	skippedSqlFiles: string[],
	importedSqlCount: number
): string {
	const names = skippedSqlFiles
		.map( ( file ) => path.posix.basename( normalizeBackupPath( file ) ) )
		.join( ', ' );

	if ( importedSqlCount === 0 ) {
		return sprintf(
			/* translators: %s: one or more .sql file names that were not imported */
			__( 'Files imported. Database skipped: move %s into sql/' ),
			names
		);
	}

	return sprintf(
		/* translators: %s: one or more .sql file names that were not imported */
		_n(
			'Skipped %s: move it into sql/.',
			'Skipped %s: move them into sql/.',
			skippedSqlFiles.length
		),
		names
	);
}
