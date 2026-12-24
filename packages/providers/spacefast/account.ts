import { createHash, randomBytes } from 'node:crypto';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { ConnectError, NotConnectedError } from '../errors';
import { API_URL, CLIENT_ID } from './api';
import type { SpacefastConfig } from './config';
import type { AccountServices } from '../types';

const RESOURCE = `${ API_URL }/v1`;
const OAUTH = `${ RESOURCE }/auth/oauth2`;
const SCOPES = [ 'teams:read', 'spaces:read', 'spaces:write', 'publish:write', 'offline_access' ];
const TIMEOUT = 15_000;
const REFRESH_MARGIN = 5 * 60_000;
const tokens = z.object( {
	access_token: z.string().min( 1 ),
	refresh_token: z.string().min( 1 ),
	expires_in: z.number().positive(),
} );

// False for the API keys of earlier sign-ins, which can't be renewed.
export function needsRefresh( { refreshToken, accessTokenExpiresAt }: SpacefastConfig ): boolean {
	return (
		!! refreshToken &&
		!! accessTokenExpiresAt &&
		accessTokenExpiresAt <= Date.now() + REFRESH_MARGIN
	);
}

async function requestTokens( grant: Record< string, string > ): Promise< SpacefastConfig > {
	const response = await fetch( `${ OAUTH }/token`, {
		method: 'POST',
		body: new URLSearchParams( { ...grant, client_id: CLIENT_ID, resource: RESOURCE } ),
		redirect: 'error',
		signal: AbortSignal.timeout( TIMEOUT ),
	} );
	const body = await response.json().catch( () => null );
	if (
		grant.grant_type === 'refresh_token' &&
		( body?.error === 'invalid_grant' || body?.error === 'invalid_client' )
	) {
		throw new NotConnectedError(
			__( 'Your Spacefast sign-in no longer works. Connect Spacefast again.' )
		);
	}
	if ( response.ok && body?.access_token ) {
		const granted = new Set( typeof body.scope === 'string' ? body.scope.split( ' ' ) : [] );
		if ( ! SCOPES.every( ( scope ) => granted.has( scope ) ) ) {
			const message = __(
				'Connect Spacefast again and allow WordPress Studio all the requested permissions to publish your site.'
			);
			if ( grant.grant_type === 'refresh_token' ) throw new NotConnectedError( message );
			throw new ConnectError( message, 'denied' );
		}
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
		refreshToken: result.data.refresh_token,
		accessTokenExpiresAt: Date.now() + result.data.expires_in * 1000,
	};
}

export const spacefastAccount: AccountServices< SpacefastConfig > = {
	async start( _method, { redirectUri } ) {
		if ( ! redirectUri ) throw new ConnectError( __( 'Start signing in to Spacefast again.' ) );
		const verifier = randomBytes( 32 ).toString( 'base64url' );
		const state = randomBytes( 32 ).toString( 'base64url' );
		const url = new URL( `${ OAUTH }/authorize` );
		url.search = new URLSearchParams( {
			client_id: CLIENT_ID,
			response_type: 'code',
			redirect_uri: redirectUri,
			resource: RESOURCE,
			scope: SCOPES.join( ' ' ),
			state,
			code_challenge: createHash( 'sha256' ).update( verifier ).digest( 'base64url' ),
			code_challenge_method: 'S256',
		} ).toString();
		return { url: url.toString(), handoff: { state, verifier, redirectUri } };
	},

	async connect( _method, { code, verifier, redirectUri } ) {
		if ( ! code || ! verifier || ! redirectUri ) {
			throw new ConnectError( __( 'Start signing in to Spacefast again.' ) );
		}
		return requestTokens( {
			grant_type: 'authorization_code',
			code,
			code_verifier: verifier,
			redirect_uri: redirectUri,
		} );
	},

	async disconnect( { refreshToken } ) {
		if ( ! refreshToken ) return;
		await fetch( `${ OAUTH }/revoke`, {
			method: 'POST',
			body: new URLSearchParams( {
				client_id: CLIENT_ID,
				token: refreshToken,
				token_type_hint: 'refresh_token',
			} ),
			redirect: 'error',
			signal: AbortSignal.timeout( TIMEOUT ),
		} );
	},

	async refresh( config ) {
		if ( ! config.refreshToken || ! needsRefresh( config ) ) {
			return;
		}
		return requestTokens( {
			grant_type: 'refresh_token',
			refresh_token: config.refreshToken,
		} );
	},
};
