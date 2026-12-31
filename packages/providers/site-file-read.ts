import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from './errors';
import { isSiteFileUrl } from './site-conversation-files';
import type { AgentFetch } from './a2a/request';

/**
 * Opens a file a chat links to, without credentials. A message can name any address, so only the
 * site's own is read, and redirects aren't followed. It is always answered as a download, so a page
 * from the site can't open as one of the app's own; an image shows all the same.
 */
export async function openSiteFile(
	url: string,
	siteUrl: string,
	send: AgentFetch = fetch
): Promise< Response > {
	const fail = () =>
		new RemoteSiteError( __( 'This file couldn’t be read from the site.' ), 'site_chat_file' );
	if ( ! isSiteFileUrl( url ) || new URL( url ).origin !== new URL( siteUrl ).origin ) {
		throw fail();
	}
	const abort = new AbortController();
	const timer = setTimeout( () => abort.abort(), 60_000 );
	const response = await send( url, {
		method: 'GET',
		redirect: 'error',
		signal: abort.signal,
	} )
		.catch( ( error: unknown ) => {
			throw error instanceof RemoteSiteError ? error : fail();
		} )
		.finally( () => clearTimeout( timer ) );
	if ( ! response.ok || ! response.body ) {
		await response.body?.cancel();
		throw fail();
	}
	return new Response( response.body, {
		headers: {
			'Content-Type': response.headers.get( 'content-type' ) || 'application/octet-stream',
			'Content-Disposition': 'attachment',
			'X-Content-Type-Options': 'nosniff',
			'Cross-Origin-Resource-Policy': 'same-origin',
			'Cache-Control': 'private, max-age=3600',
		},
	} );
}
