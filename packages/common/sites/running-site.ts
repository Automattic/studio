import { ADMIN_API_SECRET_HEADER, getAdminApiSecret } from '@studio/common/lib/admin-api-secret';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';

const TIMEOUT_MS = 10_000;

/**
 * Reads from a site through its running server, which skips the seconds WP-CLI takes to
 * start. Rejects when the site is stopped, or was started by a Studio without the action.
 */
export async function queryRunningSite(
	port: number,
	action: 'get_global_styles' | 'get_active_theme'
): Promise< unknown > {
	const response = await fetch( `http://localhost:${ port }/?studio-admin-api`, {
		method: 'POST',
		headers: { [ ADMIN_API_SECRET_HEADER ]: await getAdminApiSecret() },
		body: new URLSearchParams( { action } ),
		// A redirect would carry the secret to wherever the site points.
		redirect: 'error',
		signal: AbortSignal.timeout( TIMEOUT_MS ),
	} );
	if ( ! response.ok ) {
		throw new Error( `The site answered ${ response.status } to ${ action }` );
	}
	return parseJsonFromPhpOutput( await response.text() );
}
