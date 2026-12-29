import http from 'node:http';
import https from 'node:https';
import { createServer } from 'node:net';
import { Readable } from 'node:stream';
import { checkServerIdentity, type PeerCertificate } from 'node:tls';
import { __, sprintf } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import type { AgentFetch } from '../a2a/request';
import { forwardSsh, type SshConnection } from './shell';

const loopback = '127.0.0.1';
const listeners = new Map< string, Promise< number > >();

function listen( id: string, site: SshConnection, address: string ): Promise< number > {
	const key = JSON.stringify( [ id, address ] );
	let port = listeners.get( key );
	if ( ! port ) {
		port = new Promise< number >( ( resolve, reject ) => {
			const listener = createServer( ( socket ) => {
				socket.on( 'error', () => socket.destroy() );
				void forwardSsh( site, address, socket ).catch( () => socket.destroy() );
			} );
			listener.on( 'error', reject );
			listener.listen( 0, loopback, () => {
				listener.unref();
				const address = listener.address();
				if ( address && typeof address !== 'string' ) resolve( address.port );
			} );
		} ).catch( ( error: unknown ) => {
			listeners.delete( key );
			throw error;
		} );
		listeners.set( key, port );
	}
	return port;
}

// Only the TCP destination changes. WordPress still sees its own Host, and HTTPS verifies its name.
export function agentForward( id: string, site: SshConnection, origin: URL ): AgentFetch {
	const secure = origin.protocol === 'https:';
	const address = `${ origin.hostname }:${ origin.port || ( secure ? 443 : 80 ) }`;
	return async ( url, init ) => {
		const target = new URL( url );
		if ( target.origin !== origin.origin ) throw new Error( 'Unexpected site agent origin' );
		const { signal } = init;
		try {
			signal?.throwIfAborted();
			const port = await listen( id, site, address );
			return await new Promise< Response >( ( resolve, reject ) => {
				const headers = new Headers( init.headers );
				headers.set( 'Host', target.host );
				if ( init.body !== undefined ) {
					headers.set( 'Content-Length', String( Buffer.byteLength( init.body ) ) );
				}
				const request = ( secure ? https : http ).request(
					{
						hostname: loopback,
						port,
						path: target.pathname + target.search,
						method: init.method,
						headers: Object.fromEntries( headers ),
						agent: false,
						signal: signal ?? undefined,
						...( secure && {
							servername: target.hostname === 'localhost' ? 'localhost' : '',
							checkServerIdentity: ( _: string, cert: PeerCertificate ) =>
								checkServerIdentity( target.hostname.replace( /^\[|\]$/g, '' ), cert ),
						} ),
					},
					( incoming ) => {
						const status = incoming.statusCode!;
						if ( [ 301, 302, 303, 307, 308 ].includes( status ) ) {
							incoming.destroy();
							reject( new Error( __( 'The site’s agent returned an unexpected redirect.' ) ) );
							return;
						}
						const body = [ 204, 205, 304 ].includes( status ) ? null : Readable.toWeb( incoming );
						if ( ! body ) incoming.resume();
						try {
							const headers = new Headers();
							for ( const [ name, values ] of Object.entries( incoming.headersDistinct ) ) {
								for ( const value of values ?? [] ) headers.append( name, value );
							}
							resolve(
								new Response( body as ReadableStream< Uint8Array > | null, { status, headers } )
							);
						} catch ( error ) {
							incoming.destroy();
							reject( error );
						}
					}
				);
				request.on( 'error', reject );
				request.end( init.body );
			} );
		} catch ( error ) {
			signal?.throwIfAborted();
			if ( ! ( error instanceof Error && 'code' in error ) ) throw error;
			throw new RemoteSiteError(
				sprintf(
					// translators: %s: an SSH destination, such as deploy@example.com
					__(
						'Could not reach the site’s agent over SSH. Check that SSH forwarding works on %s and that the site is running.'
					),
					site.destination
				),
				'ssh_agent'
			);
		}
	};
}
