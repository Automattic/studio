import { randomUUID } from 'expo-crypto';
import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { openAuthSessionAsync } from 'expo-web-browser';
import { z } from 'zod';
import { parseWpcomRedirect, wpcomApi, wpcomAuthorizationUrl, wpcomRedirect } from './wpcom-oauth';
import { parseWpcomSites } from './wpcom-sites';

const key = 'studio-agents.wpcom-account';
const accountSchema = z.object( {
	id: z.number().int().positive(),
	token: z.string().min( 1 ),
	expiresAt: z.number(),
} );
type Account = z.infer< typeof accountSchema >;

export class SignInAgainError extends Error {
	constructor() {
		super( 'Sign in again to WordPress.com.' );
	}
}

const authError = z.object( { error: z.string().optional(), code: z.string().optional() } );

export function throwOnWpcomAuthError( status: number, body: unknown ) {
	const result = authError.safeParse( body );
	const code = result.data?.error ?? result.data?.code;
	if ( status === 401 || code === 'invalid_token' || code === 'expired_token' ) {
		throw new SignInAgainError();
	}
}

const bearer = ( token: string ) => `Bearer ${ token }`;

async function getJson( url: string, token: string, failure: string, signal?: AbortSignal ) {
	const response = await fetch( url, {
		redirect: 'error',
		headers: { Authorization: bearer( token ), Accept: 'application/json' },
		signal,
	} );
	const data: unknown = await response.json().catch( () => null );
	throwOnWpcomAuthError( response.status, data );
	if ( ! response.ok ) throw new Error( `${ failure } (HTTP ${ response.status }).` );
	return data;
}

export async function signInWpcom() {
	const state = randomUUID();
	const result = await openAuthSessionAsync( wpcomAuthorizationUrl( state ), wpcomRedirect ).catch(
		() => {
			throw new Error( 'Could not open WordPress.com sign-in.' );
		}
	);
	if ( result.type !== 'success' ) return false;
	const secret = parseWpcomRedirect( result.url, state );
	const account = z
		.object( { ID: accountSchema.shape.id } )
		.safeParse(
			await getJson(
				`${ wpcomApi }/rest/v1.1/me?fields=ID`,
				secret.token,
				'Could not verify your WordPress.com account'
			)
		);
	if ( ! account.success ) throw new Error( 'WordPress.com returned an unexpected account.' );
	await SecureStore.setItemAsync( key, JSON.stringify( { ...secret, id: account.data.ID } ) );
	return true;
}

export async function loadWpcomAccount(): Promise< Account | null > {
	const saved = await SecureStore.getItemAsync( key );
	return saved ? accountSchema.parse( JSON.parse( saved ) ) : null;
}

export function signOutWpcom() {
	return SecureStore.deleteItemAsync( key );
}

function requireAccount( account: Account | null, id?: number ): Account {
	if ( ! account || ( id !== undefined && account.id !== id ) || account.expiresAt <= Date.now() ) {
		throw new SignInAgainError();
	}
	return account;
}

export async function wpcomToken( accountId: number ) {
	return requireAccount( await loadWpcomAccount(), accountId ).token;
}

export async function wpcomAuthorization( accountId: number ) {
	return bearer( await wpcomToken( accountId ) );
}

export async function fetchWpcomSites( account: Account, signal?: AbortSignal ) {
	const url = new URL( `${ wpcomApi }/rest/v1.2/me/sites` );
	url.search = new URLSearchParams( {
		fields:
			'name,ID,URL,is_private,plan,options,environment_type,is_wpcom_staging_site,site_agent,site_agent_name,site_agent_icon',
		filter: 'atomic,wpcom',
		site_activity: 'active',
		options: 'created_at',
	} ).toString();
	const data = await getJson(
		url.href,
		requireAccount( account ).token,
		'Could not load WordPress.com sites',
		signal
	);
	return parseWpcomSites( data, account.id );
}
