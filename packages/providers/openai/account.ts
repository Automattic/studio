import { __ } from '@wordpress/i18n';
import { ConnectError, NotConnectedError } from '../errors';
import { MODELS_URL, openaiCatalog } from './catalog';
import { OPENAI_CHEAP_MODEL, openaiConnectInput } from './descriptor';
import type { ChatgptConfig, OpenaiConfig } from './config';
import type { AccountServices } from '../types';

// OpenAI's sign-in for agents: each sign-in registers an OAuth client for
// Studio, and the user agrees to share their ChatGPT plan with it through the
// public API.
const AUTH_URL = 'https://auth.openai.com/api/accounts';
const RESOURCE = 'https://api.openai.com/v1';
const SHARING_SCOPE = 'chatgpt.tokens.use.direct';
const REFRESH_MARGIN_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

function requestTokens( body: Record< string, string > ): Promise< Response > {
	return fetch( `${ AUTH_URL }/oauth/token`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams( { ...body, resource: RESOURCE } ),
		signal: AbortSignal.timeout( REQUEST_TIMEOUT_MS ),
	} );
}

function base64Url( bytes: Uint8Array ): string {
	return btoa( String.fromCharCode( ...bytes ) )
		.replace( /\+/g, '-' )
		.replace( /\//g, '_' )
		.replace( /=+$/, '' );
}

function readEmail( idToken: string | undefined ): string | undefined {
	try {
		const payload = idToken!.split( '.' )[ 1 ].replace( /-/g, '+' ).replace( /_/g, '/' );
		const { email } = JSON.parse( atob( payload ) );
		return typeof email === 'string' ? email : undefined;
	} catch {
		return undefined;
	}
}

async function readTokens(
	response: Response,
	clientId: string,
	redirectPath: string | undefined
): Promise< ChatgptConfig > {
	const tokens = ( await response.json() ) as {
		access_token?: string;
		refresh_token?: string;
		id_token?: string;
		expires_in?: number;
		scope?: string;
	};
	if ( ! tokens.access_token || ! tokens.refresh_token ) {
		throw new ConnectError( __( 'ChatGPT sent back an incomplete sign-in.' ) );
	}
	if ( ! tokens.scope?.split( ' ' ).includes( SHARING_SCOPE ) ) {
		throw new ConnectError(
			__( 'Allow WordPress Studio to use your ChatGPT plan when signing in.' ),
			'denied'
		);
	}
	const email = readEmail( tokens.id_token );
	return {
		method: 'chatgpt',
		clientId,
		...( redirectPath ? { redirectPath } : {} ),
		accessToken: tokens.access_token,
		refreshToken: tokens.refresh_token,
		accessTokenExpiresAt: Date.now() + ( tokens.expires_in ?? 3600 ) * 1000,
		...( email ? { email } : {} ),
	};
}

type OpenaiAccount = AccountServices< OpenaiConfig >;

const start: NonNullable< OpenaiAccount[ 'start' ] > = async (
	_method,
	{ redirectUri, hostId, remembered }
) => {
	if ( ! redirectUri ) {
		throw new Error( 'Signing in with ChatGPT needs an address on this computer.' );
	}
	const verifier = base64Url( crypto.getRandomValues( new Uint8Array( 32 ) ) );
	const challenge = base64Url(
		new Uint8Array( await crypto.subtle.digest( 'SHA-256', new TextEncoder().encode( verifier ) ) )
	);
	const state = base64Url( crypto.getRandomValues( new Uint8Array( 16 ) ) );
	const url = new URL( `${ AUTH_URL }/authorize` );
	// The first sign-in registers a client for Studio; signing in again reuses it, if OpenAI bound
	// it to this callback path.
	const clientId =
		remembered?.clientId && remembered.redirectPath === new URL( redirectUri ).pathname
			? remembered.clientId
			: undefined;
	url.search = new URLSearchParams( {
		...( clientId
			? { client_id: clientId }
			: { client_id: 'dynamic_agent_client', agent_name_hint: 'WordPress Studio' } ),
		ext_agent_host_id: `urn:uuid:${ hostId }`,
		response_type: 'code',
		redirect_uri: redirectUri,
		scope: `openid profile email offline_access resource.invoke ${ SHARING_SCOPE }`,
		resource: RESOURCE,
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
	} ).toString();
	return {
		url: url.toString(),
		handoff: {
			state,
			verifier,
			redirectUri,
			...( clientId ? { clientId } : {} ),
		},
	};
};

// Listing models checks the key without spending anything. Only a key OpenAI
// doesn't know is refused: a restricted key may not list models, and offline or
// during an OpenAI outage the key is saved unchecked.
async function connectApiKey( input: Record< string, string > ): Promise< OpenaiConfig > {
	const parsed = openaiConnectInput().safeParse( input );
	if ( ! parsed.success ) {
		throw new ConnectError( parsed.error.issues[ 0 ].message );
	}
	const { apiKey } = parsed.data;
	const response = await fetch( MODELS_URL, {
		headers: { Authorization: `Bearer ${ apiKey }` },
		signal: AbortSignal.timeout( REQUEST_TIMEOUT_MS ),
	} ).catch( () => undefined );
	if ( response?.status === 401 ) {
		throw new ConnectError( __( 'OpenAI rejected this API key. Check the key and try again.' ) );
	}
	return openaiCatalog.withAccountModels( { method: 'api-key', apiKey }, OPENAI_CHEAP_MODEL );
}

// A first sign-in's redirect names the client OpenAI registered for it.
const connect: OpenaiAccount[ 'connect' ] = async ( method, input ) => {
	if ( method === 'api-key' ) {
		return connectApiKey( input );
	}
	const clientId = input.client_id ?? input.clientId;
	if ( ! input.code || ! clientId || ! input.verifier || ! input.redirectUri ) {
		throw new ConnectError( __( 'Start signing in with ChatGPT again.' ) );
	}
	const response = await requestTokens( {
		grant_type: 'authorization_code',
		client_id: clientId,
		code: input.code,
		code_verifier: input.verifier,
		redirect_uri: input.redirectUri,
	} );
	if ( ! response.ok ) {
		throw new ConnectError(
			__( 'ChatGPT sign-in could not be completed. Try again.' ),
			'unverified'
		);
	}
	return openaiCatalog.withAccountModels(
		await readTokens(
			response,
			clientId,
			URL.canParse( input.redirectUri ) ? new URL( input.redirectUri ).pathname : undefined
		),
		OPENAI_CHEAP_MODEL
	);
};

// Renews the access token shortly before it expires. A refresh token OpenAI
// no longer accepts means the user has to sign in again.
const refresh: NonNullable< OpenaiAccount[ 'refresh' ] > = async ( config ) => {
	if (
		config.method === 'api-key' ||
		config.accessTokenExpiresAt - Date.now() > REFRESH_MARGIN_MS
	) {
		return undefined;
	}
	const response = await requestTokens( {
		grant_type: 'refresh_token',
		client_id: config.clientId,
		refresh_token: config.refreshToken,
	} );
	if ( response.status === 400 || response.status === 401 ) {
		throw new NotConnectedError( 'Your ChatGPT sign-in expired. Connect ChatGPT again.' );
	}
	if ( ! response.ok ) {
		throw new Error( `ChatGPT sign-in could not be renewed (${ response.status }).` );
	}
	return {
		...( await readTokens( response, config.clientId, config.redirectPath ) ),
		...( config.models ? { models: config.models } : {} ),
	};
};

export const openaiAccount: OpenaiAccount = { start, connect, refresh };
