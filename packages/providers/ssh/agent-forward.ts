import http from 'node:http';
import { Readable } from 'node:stream';
import { __ } from '@wordpress/i18n';
import { forwardSsh, type SshConnection } from './shell';
import type { AgentFetch } from '../a2a/request';

/**
 * Sends requests for `origin`, an address only the server can reach, through SSH. Nothing listens on
 * this computer, and WordPress sees its own address as the host.
 */
export function agentForward( site: SshConnection, origin: string ): AgentFetch {
	return async ( url, { method, headers, body, signal } ) => {
		const target = new URL( url );
		if ( target.origin !== origin ) {
			throw new Error( `Expected a request for ${ origin }.` );
		}
		signal?.throwIfAborted();
		const { stream, failure } = await forwardSsh(
			site,
			`${ target.hostname }:${ target.port || 80 }`
		);
		return new Promise( ( resolve, reject ) => {
			const request = http.request( target, {
				method,
				headers: Object.fromEntries( new Headers( headers ) ),
				signal: signal ?? undefined,
				createConnection: () => stream,
			} );
			request.on( 'error', ( error ) => {
				stream.destroy();
				if ( signal?.aborted ) {
					reject( signal.reason );
				} else {
					void failure.then( ( sshFailure ) => reject( sshFailure ?? error ) );
				}
			} );
			request.on( 'response', ( response ) => {
				const status = response.statusCode!;
				if ( status >= 300 && status < 400 ) {
					response.destroy();
					reject( new Error( __( 'The site’s agent returned an unexpected redirect.' ) ) );
					return;
				}
				const empty = status === 204 || status === 205;
				if ( empty ) {
					response.resume();
				}
				resolve(
					new Response(
						empty ? null : ( Readable.toWeb( response ) as ReadableStream< Uint8Array > ),
						{
							status,
							headers: Object.entries( response.headersDistinct ).flatMap(
								( [ name, values = [] ] ) =>
									values.map( ( value ): [ string, string ] => [ name, value ] )
							),
						}
					)
				);
			} );
			request.end( body );
		} );
	};
}
