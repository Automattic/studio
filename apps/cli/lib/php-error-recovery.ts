import { PROXY_PROCESS_NAME } from '@studio/common/constants';

/**
 * Whether a site start failure should leave a recovery listener on the site port.
 * Port conflicts, aborted starts, and proxy failures are infrastructure problems,
 * not a WordPress bootstrap or PHP error the recovery page can explain.
 */
export function isRecoverableStartError( error: unknown ): boolean {
	if ( ! ( error instanceof Error ) ) {
		return false;
	}

	const message = error.message;
	return (
		! message.includes( 'EADDRINUSE' ) &&
		! message.includes( 'Operation aborted' ) &&
		! message.includes( PROXY_PROCESS_NAME ) &&
		/SQLite database connection failed|Error establishing a database connection|wp-die-message|(?:PHP )?(?:Fatal|Parse) error|critical error|Uncaught (?:Error|Exception)/i.test(
			message
		)
	);
}

export function getRecoveryErrorMessage( error: unknown ): string {
	const message = error instanceof Error ? error.message : String( error );
	const sqliteMatch = message.match( /SQLite database connection failed:[^\n<]*/i );
	if ( sqliteMatch ) {
		return sqliteMatch[ 0 ].trim();
	}

	const dbMatch = message.match( /Error establishing a database connection[^\n<]*/i );
	if ( dbMatch ) {
		return dbMatch[ 0 ].trim();
	}

	const wpDieMatch = message.match( /<div class="wp-die-message"[^>]*>([\s\S]*?)<\/div>/i );
	if ( wpDieMatch ) {
		const textContent = wpDieMatch[ 1 ]
			.replace( /<[^>]+>/g, ' ' )
			.replace( /\s+/g, ' ' )
			.trim();
		if ( textContent ) {
			return textContent;
		}
	}

	const fatalMatch = message.match( /PHP Fatal error:\s*(.+)/i );
	if ( fatalMatch ) {
		return `PHP Fatal error: ${ fatalMatch[ 1 ].trim() }`;
	}

	const firstLine = message
		.split( '\n' )
		.map( ( line ) => line.trim() )
		.find( Boolean );
	return firstLine || 'WordPress failed to start';
}
