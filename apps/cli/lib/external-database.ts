import { __ } from '@wordpress/i18n';
import { ExpectedLoggerError, LoggerError } from 'cli/lib/logger-error';
import { needsSqliteSetup } from 'cli/lib/sqlite-integration';

const DATABASE_CONNECTION_ERROR = 'Error establishing a database connection';

/**
 * The error to show when a site that uses its own database server could not reach it.
 *
 * Studio leaves a folder alone when its wp-config.php comes with no SQLite files (see
 * `needsSqliteSetup`), so WordPress connects to the server that file names, and a
 * server that isn't running or refuses the login is not a Studio failure.
 */
export function getExternalDatabaseError(
	sitePath: string,
	error: unknown
): LoggerError | undefined {
	if ( ! String( error ).includes( DATABASE_CONNECTION_ERROR ) || needsSqliteSetup( sitePath ) ) {
		return undefined;
	}
	return new ExpectedLoggerError(
		__(
			'WordPress could not connect to the database that the wp-config.php file in this folder points to. Check that the database server is running and that the settings in wp-config.php are correct, then try again, or import a backup of the site into a new site.'
		)
	);
}
