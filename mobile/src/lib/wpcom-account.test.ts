import { beforeEach, expect, it, vi } from 'vitest';
import {
	fetchWpcomSites,
	loadWpcomAccount,
	SignInAgainError,
	signInWpcom,
	signOutWpcom,
	wpcomAuthorization,
} from './wpcom-account';

const { fetch, open, getItemAsync, setItemAsync, deleteItemAsync } = vi.hoisted( () => ( {
	fetch: vi.fn< typeof globalThis.fetch >(),
	open: vi.fn(),
	getItemAsync: vi.fn(),
	setItemAsync: vi.fn(),
	deleteItemAsync: vi.fn(),
} ) );
vi.mock( 'expo/fetch', () => ( { fetch } ) );
vi.mock( 'expo-crypto', () => ( { randomUUID: () => 'request-state' } ) );
vi.mock( 'expo-web-browser', () => ( { openAuthSessionAsync: open } ) );
vi.mock( 'expo-secure-store', () => ( { getItemAsync, setItemAsync, deleteItemAsync } ) );

beforeEach( () => vi.resetAllMocks() );

const account = { id: 1, token: 'example-token', expiresAt: 4_102_444_800_000 };

it( 'verifies the OAuth account, stores the token in SecureStore and deletes it on sign-out', async () => {
	open.mockResolvedValueOnce( {
		type: 'success',
		url: 'wp-studio://auth#access_token=example-token&state=request-state&expires_in=60',
	} );
	fetch.mockResolvedValueOnce( Response.json( { ID: 1 } ) );
	expect( await signInWpcom() ).toBe( true );
	expect( fetch ).toHaveBeenCalledWith(
		'https://public-api.wordpress.com/rest/v1.1/me?fields=ID',
		expect.objectContaining( {
			headers: { Authorization: 'Bearer example-token', Accept: 'application/json' },
		} )
	);
	const [ key, value ] = setItemAsync.mock.calls[ 0 ];
	expect( JSON.parse( value ) ).toMatchObject( { id: account.id, token: account.token } );
	getItemAsync.mockResolvedValueOnce( value );
	expect( await loadWpcomAccount() ).toEqual( JSON.parse( value ) );
	await signOutWpcom();
	expect( deleteItemAsync ).toHaveBeenCalledWith( key );
} );

it( 'fetches active sites with bearer authentication and reports a rejected token', async () => {
	fetch.mockResolvedValueOnce( Response.json( { sites: [ { ID: 5, site_agent: true } ] } ) );
	expect( await fetchWpcomSites( account ) ).toMatchObject( [ { id: 5, accountId: 1 } ] );
	const [ url, options ] = fetch.mock.calls[ 0 ];
	const parsed = new URL( String( url ) );
	expect( parsed.origin + parsed.pathname ).toBe(
		'https://public-api.wordpress.com/rest/v1.2/me/sites'
	);
	expect( Object.fromEntries( parsed.searchParams ) ).toEqual( {
		fields:
			'name,ID,URL,is_private,plan,options,environment_type,is_wpcom_staging_site,site_agent,site_agent_name,site_agent_icon',
		filter: 'atomic,wpcom',
		site_activity: 'active',
		options: 'created_at',
	} );
	expect( options ).toMatchObject( {
		redirect: 'error',
		headers: { Authorization: 'Bearer example-token' },
	} );
	fetch.mockResolvedValueOnce( Response.json( {}, { status: 401 } ) );
	await expect( fetchWpcomSites( account ) ).rejects.toThrow( SignInAgainError );
} );

it( 'does not use a token for an expired or different account', async () => {
	getItemAsync.mockResolvedValueOnce( JSON.stringify( { ...account, expiresAt: 0 } ) );
	await expect( wpcomAuthorization( 1 ) ).rejects.toThrow( SignInAgainError );
	getItemAsync.mockResolvedValueOnce( JSON.stringify( account ) );
	await expect( wpcomAuthorization( 2 ) ).rejects.toThrow( SignInAgainError );
} );
