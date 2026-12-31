import { __ } from '@wordpress/i18n';
import { toBase64 } from './base64';
import { RemoteSiteError } from './errors';
import { isSiteFileUrl } from './site-conversation-files';
import type { AgentFetch } from './a2a/request';
import type { SiteFileData } from './types';

// The action that reads a chat's file for the UI, which can't always load it from its address.
export const READ_CONVERSATION_FILE = 'readConversationFile';

const MAX_BYTES = 32 * 1024 * 1024;

/**
 * Reads a file a chat links to, without credentials. A message can name any address, so only the
 * site's own is read, and redirects aren't followed.
 */
export async function readSiteFile(
	url: string,
	siteUrl: string,
	send: AgentFetch = fetch
): Promise< SiteFileData > {
	const fail = ( message: string = __( 'This file couldn’t be read from the site.' ) ): never => {
		throw new RemoteSiteError( message, 'site_chat_file' );
	};
	if ( ! isSiteFileUrl( url ) || new URL( url ).origin !== new URL( siteUrl ).origin ) {
		return fail();
	}
	const response = await send( url, {
		method: 'GET',
		redirect: 'error',
		signal: AbortSignal.timeout( 60_000 ),
	} ).catch( ( error: unknown ) => {
		if ( error instanceof RemoteSiteError ) throw error;
		return fail();
	} );
	if ( ! response.ok || ! response.body ) {
		await response.body?.cancel();
		return fail();
	}
	const chunks: Uint8Array[] = [];
	let size = 0;
	const reader = response.body.getReader();
	for (;;) {
		const { done, value } = await reader.read().catch( () => fail() );
		if ( done ) break;
		size += value.length;
		if ( size > MAX_BYTES ) {
			await reader.cancel();
			return fail( __( 'This file is too large to open in WordPress Studio.' ) );
		}
		chunks.push( value );
	}
	const bytes = new Uint8Array( size );
	let offset = 0;
	for ( const chunk of chunks ) {
		bytes.set( chunk, offset );
		offset += chunk.length;
	}
	return {
		data: toBase64( bytes ),
		mediaType:
			response.headers.get( 'content-type' )?.split( ';' )[ 0 ].trim() ||
			'application/octet-stream',
	};
}
