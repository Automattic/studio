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
		! message.includes( PROXY_PROCESS_NAME )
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

export function generateErrorPageHtml( errorMessage: string ): string {
	const escaped = errorMessage
		.replace( /&/g, '&amp;' )
		.replace( /</g, '&lt;' )
		.replace( />/g, '&gt;' );
	return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>PHP Error</title>
<style>html{background:#f1f1f1}body{background:#fff;border:1px solid #ccd0d4;color:#444;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:2em auto;padding:1em 2em;max-width:700px}h1{color:#d63638;font-size:1.3em}pre{background:#f6f7f7;border:1px solid #dcdcde;padding:1em;white-space:pre-wrap;word-wrap:break-word;font-size:13px}.info{background:#f0f6fc;border-left:4px solid #72aee6;padding:12px 16px;margin:1.5em 0}</style>
</head><body><h1>PHP Error Detected</h1><pre>${ escaped }</pre>
<div class="info"><p><strong>WordPress Studio is watching for file changes.</strong> Fix the PHP error, then refresh this page.</p></div></body></html>`;
}
