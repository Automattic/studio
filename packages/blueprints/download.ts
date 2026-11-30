import { lookup } from 'node:dns/promises';
import https from 'node:https';
import { addAbortListener } from 'node:events';
import { BlockList, isIP } from 'node:net';
import { __, sprintf } from '@wordpress/i18n';
import type { IncomingMessage } from 'node:http';

const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const blocked = new BlockList();
for ( const [ address, prefix ] of [
	[ '0.0.0.0', 8 ],
	[ '10.0.0.0', 8 ],
	[ '100.64.0.0', 10 ],
	[ '127.0.0.0', 8 ],
	[ '169.254.0.0', 16 ],
	[ '172.16.0.0', 12 ],
	[ '192.88.99.0', 24 ],
	[ '192.0.0.0', 24 ],
	[ '192.0.2.0', 24 ],
	[ '192.168.0.0', 16 ],
	[ '198.18.0.0', 15 ],
	[ '198.51.100.0', 24 ],
	[ '203.0.113.0', 24 ],
	[ '224.0.0.0', 3 ],
] as const ) {
	blocked.addSubnet( address, prefix, 'ipv4' );
}
const globalIPv6 = new BlockList();
globalIPv6.addSubnet( '2000::', 3, 'ipv6' );
blocked.addSubnet( '2001::', 23, 'ipv6' );
blocked.addSubnet( '2001:db8::', 32, 'ipv6' );
blocked.addSubnet( '2002::', 16, 'ipv6' );
blocked.addSubnet( '3fff::', 20, 'ipv6' );

function isPublicAddress( address: string ): boolean {
	return isIP( address ) === 4
		? ! blocked.check( address, 'ipv4' )
		: globalIPv6.check( address, 'ipv6' ) && ! blocked.check( address, 'ipv6' );
}

export async function downloadBlueprint( source: string ): Promise< Buffer > {
	const signal = AbortSignal.timeout( DOWNLOAD_TIMEOUT_MS );
	let url = new URL( source );
	for ( let redirects = 0; redirects <= 5; redirects++ ) {
		if ( url.protocol !== 'https:' || url.username || url.password ) {
			throw new Error( __( 'Blueprint URLs must use HTTPS without credentials.' ) );
		}
		const hostname = url.hostname.replace( /^\[|\]$/g, '' );
		// Pin the connection to the checked address, including after each redirect.
		let abortListener: Disposable | undefined;
		const addresses = await ( isIP( hostname )
			? Promise.resolve( [ { address: hostname, family: isIP( hostname ) } ] )
			: Promise.race( [
					lookup( hostname, { all: true } ),
					new Promise< never >( ( _, reject ) => {
						abortListener = addAbortListener( signal, () => reject( signal.reason ) );
					} ),
			  ] )
		).finally( () => abortListener?.[ Symbol.dispose ]() );
		signal.throwIfAborted();
		if ( ! addresses.length || addresses.some( ( { address } ) => ! isPublicAddress( address ) ) ) {
			throw new Error( __( 'Blueprint URLs must resolve to public addresses.' ) );
		}
		const response = await new Promise< IncomingMessage >( ( resolve, reject ) => {
			const request = https.get(
				url,
				{
					signal,
					agent: false,
					family: addresses[ 0 ].family,
					lookup: ( _hostname, _options, callback ) => {
						callback( null, addresses[ 0 ].address, addresses[ 0 ].family );
					},
				},
				resolve
			);
			request.on( 'error', reject );
		} );
		if ( [ 301, 302, 303, 307, 308 ].includes( response.statusCode ?? 0 ) ) {
			response.destroy();
			if ( ! response.headers.location ) {
				throw new Error( __( 'Blueprint redirect has no destination.' ) );
			}
			url = new URL( response.headers.location, url );
			continue;
		}
		try {
			if ( response.statusCode !== 200 ) {
				throw new Error(
					sprintf( __( 'Failed to fetch Blueprint: HTTP %d' ), response.statusCode ?? 0 )
				);
			}
			if ( Number( response.headers[ 'content-length' ] ) > MAX_DOWNLOAD_BYTES ) {
				throw new Error( __( 'Blueprint download is too large.' ) );
			}
			const chunks: Buffer[] = [];
			let size = 0;
			for await ( const chunk of response ) {
				size += chunk.length;
				if ( size > MAX_DOWNLOAD_BYTES ) {
					throw new Error( __( 'Blueprint download is too large.' ) );
				}
				chunks.push( chunk );
			}
			return Buffer.concat( chunks, size );
		} finally {
			response.destroy();
		}
	}
	throw new Error( __( 'Too many Blueprint redirects.' ) );
}
