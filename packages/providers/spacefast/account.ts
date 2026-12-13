import { createHash, randomBytes } from 'node:crypto';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { ConnectError, NotConnectedError } from '../errors';
import { API_URL } from './api';
import type { SpacefastConfig } from './config';
import type { AccountServices } from '../types';

const RESOURCE = `${ API_URL }/v1`;
const OAUTH = `${ RESOURCE }/auth/oauth2`;
const SCOPE = 'teams:read spaces:read spaces:write publish:write offline_access';
const TIMEOUT = 15_000;
const tokens = z.object( {
	access_token: z.string().min( 1 ),
	refresh_token: z.string().min( 1 ),
	expires_in: z.number().positive(),
} );

async function registerClient() {
	const response = await fetch( `${ OAUTH }/register`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify( {
			client_name: 'WordPress Studio',
			client_uri: 'https://developer.wordpress.com/studio/',
			application_type: 'native',
			redirect_uris: [
				'wp-studio://auth/spacefast',
				'http://127.0.0.1/auth/spacefast',
				'http://localhost/auth/spacefast',
			],
			grant_types: [ 'authorization_code', 'refresh_token' ],
			response_types: [ 'code' ],
			token_endpoint_auth_method: 'none',
			resources: [ RESOURCE ],
			scope: SCOPE,
		} ),
		redirect: 'error',
		signal: AbortSignal.timeout( TIMEOUT ),
	} );
	const result = z
		.object( { client_id: z.string().min( 1 ) } )
		.safeParse( await response.json().catch( () => null ) );
	if ( ! response.ok || ! result.success ) {
		throw new ConnectError( __( 'Could not start Spacefast sign-in. Try again.' ), 'unverified' );
	}
	return result.data.client_id;
}

async function requestTokens(
	clientId: string,
	grant: Record< string, string >
): Promise< SpacefastConfig > {
	const response = await fetch( `${ OAUTH }/token`, {
		method: 'POST',
		body: new URLSearchParams( { ...grant, client_id: clientId, resource: RESOURCE } ),
		redirect: 'error',
		signal: AbortSignal.timeout( TIMEOUT ),
	} );
	const body = await response.json().catch( () => null );
	if ( body?.error === 'invalid_client' && registration === clientId ) registration = undefined;
	if (
		grant.grant_type === 'refresh_token' &&
		( body?.error === 'invalid_grant' || body?.error === 'invalid_client' )
	) {
		throw new NotConnectedError(
			__( 'Your Spacefast sign-in no longer works. Connect Spacefast again.' )
		);
	}
	const result = tokens.safeParse( body );
	if ( ! response.ok || ! result.success ) {
		throw new ConnectError(
			__( 'Could not complete Spacefast sign-in. Try again.' ),
			'unverified'
		);
	}
	return {
		apiKey: result.data.access_token,
		clientId,
		refreshToken: result.data.refresh_token,
		accessTokenExpiresAt: Date.now() + result.data.expires_in * 1000,
	};
}

// Reuse the public registration if the user closes the browser and tries again.
let registration: string | undefined;

export const spacefastAccount: AccountServices< SpacefastConfig > = {
	async start( _method, { redirectUri } ) {
		if ( ! redirectUri ) throw new ConnectError( __( 'Start signing in to Spacefast again.' ) );
		const clientId = ( registration ??= await registerClient() );
		const verifier = randomBytes( 32 ).toString( 'base64url' );
		const state = randomBytes( 32 ).toString( 'base64url' );
		const url = new URL( `${ OAUTH }/authorize` );
		url.search = new URLSearchParams( {
			client_id: clientId,
			response_type: 'code',
			redirect_uri: redirectUri,
			resource: RESOURCE,
			scope: SCOPE,
			state,
			code_challenge: createHash( 'sha256' ).update( verifier ).digest( 'base64url' ),
			code_challenge_method: 'S256',
		} ).toString();
		return { url: url.toString(), handoff: { state, clientId, verifier, redirectUri } };
	},

	async connect( _method, { clientId, code, verifier, redirectUri } ) {
		if ( ! clientId || ! code || ! verifier || ! redirectUri ) {
			throw new ConnectError( __( 'Start signing in to Spacefast again.' ) );
		}
		return requestTokens( clientId, {
			grant_type: 'authorization_code',
			code,
			code_verifier: verifier,
			redirect_uri: redirectUri,
		} );
	},

	async disconnect( { clientId, refreshToken } ) {
		if ( ! clientId || ! refreshToken ) return;
		await fetch( `${ OAUTH }/revoke`, {
			method: 'POST',
			body: new URLSearchParams( {
				client_id: clientId,
				token: refreshToken,
				token_type_hint: 'refresh_token',
			} ),
			redirect: 'error',
			signal: AbortSignal.timeout( TIMEOUT ),
		} );
	},

	async refresh( config ) {
		// A publish can poll for ten minutes after the files have uploaded.
		if (
			! config.refreshToken ||
			! config.clientId ||
			! config.accessTokenExpiresAt ||
			config.accessTokenExpiresAt > Date.now() + 11 * 60_000
		) {
			return;
		}
		return requestTokens( config.clientId, {
			grant_type: 'refresh_token',
			refresh_token: config.refreshToken,
		} );
	},
};
