import http from 'http';
import {
	ConnectError,
	getConnectMethod,
	type PendingConnect,
	type ProviderId,
	type ProviderServices,
} from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { readSignInContext } from './provider-config';

const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const attempts = new Map< ProviderId, string >();

export function cancelProviderConnect(
	provider: ProviderId,
	attemptId = attempts.get( provider )
) {
	if ( attemptId && attempts.get( provider ) === attemptId ) {
		attempts.delete( provider );
		listeners.get( provider )?.close();
	}
}

export function assertProviderConnectAttempt( provider: ProviderId, attemptId: string ) {
	if ( attempts.get( provider ) !== attemptId ) {
		throw new ConnectError( __( 'This sign-in is no longer active.' ) );
	}
}

const CALLBACK_PATH = '/auth/callback';

// The redirect each provider's loopback sign-in waits for; starting again replaces it.
const listeners = new Map<
	ProviderId,
	{
		id: string;
		path: string;
		nativeUri?: string;
		handoff?: Record< string, string >;
		redirect: Promise< URL >;
		deliver( url: URL ): void;
		close(): void;
	}
>();

export function deliverProviderDeeplink( provider: ProviderId, url: URL ) {
	const listener = listeners.get( provider );
	if (
		! listener?.nativeUri ||
		! listener.handoff?.state ||
		url.href.split( '?' )[ 0 ] !== listener.nativeUri ||
		url.searchParams.get( 'state' ) !== listener.handoff.state
	) {
		return;
	}
	listener.deliver( url );
}

async function listenForRedirect(
	provider: ProviderId,
	attemptId: string,
	callbackPath?: string,
	nativeUri?: string
): Promise< string > {
	listeners.get( provider )?.close();
	const callback = nativeUri ? { uri: nativeUri } : { server: http.createServer() };
	let deliver!: ( url: URL ) => void;
	let fail!: ( error: Error ) => void;
	const redirect = new Promise< URL >( ( resolve, reject ) => {
		deliver = resolve;
		fail = reject;
	} );
	redirect.catch( () => undefined );
	const id = crypto.randomUUID();
	// A provider's own path or deep link is fixed, so those redirects must carry the original state.
	const path = nativeUri ? new URL( nativeUri ).pathname : callbackPath ?? CALLBACK_PATH;
	const close = () => {
		clearTimeout( timeout );
		callback.server?.closeAllConnections();
		callback.server?.close();
		fail( new ConnectError( __( 'Signing in was started again.' ) ) );
		if ( listeners.get( provider )?.id === id ) {
			listeners.delete( provider );
		}
	};
	const timeout = setTimeout( () => {
		fail( new ConnectError( __( 'Signing in took too long. Try again.' ) ) );
		close();
	}, SIGN_IN_TIMEOUT_MS );
	timeout.unref();
	if ( ! callback.server ) {
		listeners.set( provider, { id, path, nativeUri, redirect, deliver, close } );
		return callback.uri;
	}
	const { server } = callback;
	server.on( 'request', ( request, response ) => {
		const url = new URL( request.url ?? '/', 'http://127.0.0.1' );
		const expected = listeners.get( provider )?.handoff?.state;
		if (
			url.pathname !== path ||
			( callbackPath && ( ! expected || url.searchParams.get( 'state' ) !== expected ) )
		) {
			response.writeHead( 404 ).end();
			return;
		}
		response
			.writeHead( 200, { 'Content-Type': 'text/plain; charset=utf-8' } )
			.end( __( 'You can close this tab and return to WordPress Studio.' ) );
		deliver( url );
	} );
	await new Promise< void >( ( resolve, reject ) =>
		server.once( 'error', reject ).listen( 0, '127.0.0.1', resolve )
	);
	if ( attempts.get( provider ) !== attemptId ) {
		close();
		assertProviderConnectAttempt( provider, attemptId );
	}
	// Providers that register a client for Studio bind it to this address, so it stays the same
	// across sign-ins but for the port, which loopback redirects may change (RFC 8252).
	const { port } = server.address() as { port: number };
	listeners.set( provider, { id, path, redirect, deliver, close } );
	return `http://127.0.0.1:${ port }${ path }`;
}

/**
 * Starts connecting with a method that signs in on the provider's site: the user goes to the
 * returned `url`, and `connectProvider` takes its `handoff` back. A loopback sign-in listens on a
 * free port of this computer for the redirect until then, for five minutes at most.
 */
export async function startProviderConnect(
	services: ProviderServices,
	method: string,
	nativeUri?: string
): Promise< PendingConnect > {
	const { id, account } = services;
	if ( ! account?.start ) {
		throw new Error( `${ id } connects without signing in on its site` );
	}
	const connection = getConnectMethod( id, method );
	cancelProviderConnect( id );
	const attemptId = crypto.randomUUID();
	attempts.set( id, attemptId );
	try {
		const redirectUri =
			connection.kind === 'loopback'
				? await listenForRedirect( id, attemptId, connection.callbackPath, nativeUri )
				: undefined;
		const started = await account.start( method, {
			...( await readSignInContext( id ) ),
			redirectUri,
		} );
		assertProviderConnectAttempt( id, attemptId );
		if ( connection.kind === 'loopback' && connection.callbackPath ) {
			const listener = listeners.get( id );
			if ( ! listener || ! started.handoff.state ) {
				throw new ConnectError( __( 'Start signing in again.' ) );
			}
			listener.handoff = started.handoff;
			return { ...started, handoff: { attemptId } };
		}
		return { ...started, handoff: { ...started.handoff, attemptId } };
	} catch ( error ) {
		cancelProviderConnect( id, attemptId );
		throw error;
	}
}

/**
 * The redirect a loopback sign-in started for, merged into its handoff. Where the browser can't
 * reach this computer, such as over SSH, `pasteUrl` asks for the address it landed on.
 */
export async function receiveRedirect(
	provider: ProviderId,
	handoff: Record< string, string >,
	pasteUrl?: () => Promise< string >
): Promise< Record< string, string > > {
	const listener = listeners.get( provider );
	if ( ! listener || ( listener.handoff && attempts.get( provider ) !== handoff.attemptId ) ) {
		throw new ConnectError( __( 'Start signing in again.' ) );
	}
	try {
		const url = await Promise.race( [
			listener.redirect,
			...( pasteUrl ? [ pasteUrl().then( ( pasted ) => new URL( pasted.trim() ) ) ] : [] ),
		] );
		const original = listener.handoff ?? handoff;
		if ( url.pathname !== listener.path ) {
			throw new ConnectError( __( 'That sign-in was for another attempt. Try again.' ) );
		}
		if ( url.searchParams.get( 'error' ) ) {
			throw new ConnectError( __( 'Signing in was declined.' ), 'denied' );
		}
		if ( original.state && url.searchParams.get( 'state' ) !== original.state ) {
			throw new ConnectError( __( 'That sign-in was for another attempt. Try again.' ) );
		}
		return { ...Object.fromEntries( url.searchParams ), ...original };
	} finally {
		listener.close();
	}
}
