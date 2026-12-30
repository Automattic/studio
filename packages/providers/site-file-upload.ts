import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import { GET_ABILITIES } from './get-abilities';
import { requestHeaders, type EndpointOptions } from './a2a/request';
import { isSiteFileUrl, SITE_CHAT_MAX_FILE_BYTES } from './site-conversation-files';
import type { RunAbility } from './site-members';
import type { SiteConversationFile } from './types';

export async function uploadSiteConversationFile(
	{ filename, data }: Record< string, string >,
	run: RunAbility
): Promise< SiteConversationFile > {
	const fail = ( message: string ): never => {
		throw new RemoteSiteError( message, 'site_chat_upload' );
	};
	const padding = data?.endsWith( '==' ) ? 2 : data?.endsWith( '=' ) ? 1 : 0;
	if ( data && ( data.length * 3 ) / 4 - padding > SITE_CHAT_MAX_FILE_BYTES ) {
		return fail( __( 'Files must be 8 MB or smaller.' ) );
	}
	if ( ! filename || ! data ) return fail( __( 'This file could not be read.' ) );
	const output = await run( 'agents/upload-file', { filename, data } ).catch( () =>
		fail( __( 'This file couldn’t be uploaded to the Media Library.' ) )
	);
	const file = z
		.object( { url: z.string(), filename: z.string(), media_type: z.string() } )
		.safeParse( output ).data;
	if ( file && isSiteFileUrl( file.url ) ) {
		return { url: file.url, filename: file.filename, mediaType: file.media_type };
	}
	switch ( siteAbilityError( output ) ) {
		case 'rest_ability_not_found':
		case 'rest_no_route':
			return fail( __( "Update the site's Agents API to send files." ) );
		case 'agents_upload_file_forbidden':
		case 'rest_ability_cannot_execute':
		case 'ability_invalid_permissions':
			return fail( __( 'Your WordPress account can’t upload files to this site.' ) );
		case 'agents_upload_file_too_large':
			return fail( __( 'This file exceeds the site’s upload size limit.' ) );
		case 'agents_upload_file_invalid_type':
			return fail( __( 'This site doesn’t allow this file type.' ) );
		case 'agents_upload_file_invalid_data':
			return fail( __( 'This site couldn’t read the file.' ) );
		default:
			return fail( __( 'This file couldn’t be uploaded to the Media Library.' ) );
	}
}

// Use the same verified origin, credentials and transport as A2A, including plain permalinks.
export async function runAgentRestAbility(
	endpoint: EndpointOptions,
	name: string,
	input: object
) {
	const path = `/wp-abilities/v1/abilities/${ name }/run`;
	const url = new URL( endpoint.endpoint );
	if ( url.searchParams.has( 'rest_route' ) ) {
		url.searchParams.set( 'rest_route', path );
	} else {
		const pathname = url.pathname.replace( /\/agents-api\/v1\/agent\/[^/]+\/?$/, path );
		if ( pathname === url.pathname ) return { error: 'rest_no_route' };
		url.pathname = pathname;
	}
	const reads = GET_ABILITIES.includes( name );
	if ( reads ) {
		for ( const [ key, value ] of Object.entries( input ) ) {
			url.searchParams.set( `input[${ key }]`, String( value ) );
		}
	}
	const body = reads ? undefined : JSON.stringify( { input } );
	const signal = AbortSignal.timeout( 120_000 );
	const send = ( auth?: HeadersInit ) => {
		const headers = requestHeaders( auth, 'application/json' );
		headers.set( 'Content-Type', 'application/json' );
		return ( endpoint.fetch ?? fetch )( url, {
			method: reads ? 'GET' : 'POST',
			headers,
			body,
			redirect: 'error',
			signal,
		} );
	};
	let response = await send( endpoint.headers );
	if ( response.status === 401 && endpoint.refreshHeaders ) {
		await response.body?.cancel();
		response = await send( await endpoint.refreshHeaders( signal ) );
	}
	const result = await response.json().catch( () => undefined );
	return response.ok
		? result
		: {
				error:
					result?.code ?? ( response.status === 413 ? 'agents_upload_file_too_large' : undefined ),
		  };
}
