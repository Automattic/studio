import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectError, NotConnectedError } from '../../errors';
import { spacefastServices } from '../services';

afterEach( () => {
	vi.unstubAllGlobals();
} );

const scope = 'teams:read spaces:read spaces:write publish:write offline_access';
const account = spacefastServices.account!;

it( 'binds the code exchange and revocation to the WordPress Studio client', async () => {
	const requests: Request[] = [];
	vi.stubGlobal( 'fetch', async ( url: string, init: RequestInit ) => {
		requests.push( new Request( url, init ) );
		return Response.json( {
			access_token: 'access',
			refresh_token: 'refresh',
			expires_in: 900,
			scope,
		} );
	} );
	const redirectUri = 'wp-studio://auth/spacefast';
	const { url, handoff } = await account.start!( 'sign-in', { redirectUri, hostId: 'host' } );
	const auth = new URL( url );
	expect( auth.origin + auth.pathname ).toBe(
		'https://api.spacefast.com/v1/auth/oauth2/authorize'
	);
	expect( Object.fromEntries( auth.searchParams ) ).toEqual( {
		client_id: 'wordpress-studio',
		redirect_uri: redirectUri,
		response_type: 'code',
		code_challenge_method: 'S256',
		resource: 'https://api.spacefast.com/v1',
		scope,
		state: handoff.state,
		code_challenge: createHash( 'sha256' ).update( handoff.verifier ).digest( 'base64url' ),
	} );
	const config = await account.connect( 'sign-in', { ...handoff, code: 'approved' } );
	expect( requests[ 0 ].url ).toBe( 'https://api.spacefast.com/v1/auth/oauth2/token' );
	expect( Object.fromEntries( await requests[ 0 ].formData() ) ).toEqual( {
		grant_type: 'authorization_code',
		client_id: 'wordpress-studio',
		code: 'approved',
		code_verifier: handoff.verifier,
		redirect_uri: redirectUri,
		resource: 'https://api.spacefast.com/v1',
	} );
	expect( config ).toEqual( {
		apiKey: 'access',
		refreshToken: 'refresh',
		accessTokenExpiresAt: expect.any( Number ),
	} );
	await expect( account.refresh!( config ) ).resolves.toBeUndefined();
	await account.disconnect!( config );
	expect( requests[ 1 ].url ).toBe( 'https://api.spacefast.com/v1/auth/oauth2/revoke' );
	expect( Object.fromEntries( await requests[ 1 ].formData() ) ).toEqual( {
		client_id: 'wordpress-studio',
		token: 'refresh',
		token_type_hint: 'refresh_token',
	} );
} );

it( 'leaves existing API keys out of OAuth refresh and revocation', async () => {
	vi.stubGlobal( 'fetch', async () => {
		throw new Error( 'Unexpected OAuth request' );
	} );
	const legacy = { apiKey: 'legacy', expiresAt: null };
	await expect( account.refresh!( legacy ) ).resolves.toBeUndefined();
	await expect( account.disconnect!( legacy ) ).resolves.toBeUndefined();
} );

it( 'asks for the missing permissions on sign-in or a narrowed refresh', async () => {
	vi.stubGlobal( 'fetch', async () =>
		Response.json( {
			access_token: 'limited',
			refresh_token: 'next',
			expires_in: 900,
			scope: 'teams:read spaces:read spaces:write offline_access',
		} )
	);
	await expect(
		account.connect( 'sign-in', {
			code: 'limited',
			verifier: 'verifier',
			redirectUri: 'http://127.0.0.1:41237/auth/spacefast',
		} )
	).rejects.toMatchObject( {
		reason: 'denied',
		message: expect.stringContaining( 'permissions' ),
	} );
	await expect(
		account.refresh!( { apiKey: 'expired', refreshToken: 'original', accessTokenExpiresAt: 1 } )
	).rejects.toBeInstanceOf( NotConnectedError );
} );

it( 'rotates expired credentials and distinguishes revocation from a temporary failure', async () => {
	const expired = {
		apiKey: 'expired',
		refreshToken: 'original',
		accessTokenExpiresAt: 1,
	};
	const refresh = account.refresh!;
	const fetch = vi
		.fn()
		.mockResolvedValueOnce(
			Response.json( { access_token: 'fresh', refresh_token: 'next', expires_in: 900, scope } )
		)
		.mockResolvedValueOnce( new Response( null, { status: 503 } ) )
		.mockResolvedValueOnce( Response.json( { error: 'invalid_grant' }, { status: 400 } ) );
	vi.stubGlobal( 'fetch', fetch );
	await expect( refresh( expired ) ).resolves.toMatchObject( {
		apiKey: 'fresh',
		refreshToken: 'next',
	} );
	expect( Object.fromEntries( fetch.mock.calls[ 0 ][ 1 ].body ) ).toEqual( {
		grant_type: 'refresh_token',
		client_id: 'wordpress-studio',
		refresh_token: 'original',
		resource: 'https://api.spacefast.com/v1',
	} );
	await expect( refresh( expired ) ).rejects.toBeInstanceOf( ConnectError );
	await expect( refresh( expired ) ).rejects.toBeInstanceOf( NotConnectedError );
} );

it( 'asks to connect again when the key no longer works', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () => new Response( JSON.stringify( { title: 'Unauthorized' } ), { status: 401 } )
		)
	);

	await expect( spacefastServices.sites!.list( { apiKey: 'sfa_old' } ) ).rejects.toBeInstanceOf(
		NotConnectedError
	);
} );

it( 'keeps the team slug for site-specific dashboard links', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async ( url: URL ) =>
				new Response(
					JSON.stringify( {
						data:
							url.pathname === '/v1/teams'
								? [ { id: 'team', name: 'Studio', slug: 'studio' } ]
								: [
										{
											id: 'space',
											title: 'Example',
											slug: 'example',
											liveUrl: 'https://example.space.fast',
											teamId: 'team',
										},
								  ],
					} )
				)
		)
	);
	const [ site ] = await spacefastServices.sites!.list( { apiKey: 'test' } );
	expect( site ).toMatchObject( { teamSlug: 'studio', slug: 'example' } );
} );

it.each( [
	{ privateOnly: false, requested: 'public', access: 'public' },
	{ privateOnly: false, requested: 'private', access: 'private' },
	{ privateOnly: true, requested: undefined, access: 'private' },
	{ privateOnly: true, requested: 'public', access: undefined },
] as const )(
	'enforces team access when creating a Space ($privateOnly, $requested)',
	async ( { privateOnly, requested, access } ) => {
		const fetch = vi.fn( async ( url: URL, _options: RequestInit ) => {
			if ( url.pathname === '/v1/teams' ) {
				return Response.json( { data: [ { id: 'team', name: 'Studio', slug: 'studio' } ] } );
			}
			if ( url.pathname === '/v1/teams/team/access/defaults' ) {
				return Response.json( { data: { privateSpacesOnly: privateOnly } } );
			}
			return Response.json( {
				data: {
					space: {
						id: 'spc_1',
						title: 'Example',
						slug: 'example',
						liveUrl: 'https://example.space.fast',
						teamId: 'team',
					},
				},
			} );
		} );
		vi.stubGlobal( 'fetch', fetch );
		const config = { apiKey: 'test' };
		await expect( spacefastServices.sites!.creationVisibility!( config ) ).resolves.toBe(
			privateOnly ? 'private' : 'public'
		);
		const creation = spacefastServices.sites!.create!( config, {
			name: 'Example',
			visibility: requested,
		} );
		if ( ! access ) {
			await expect( creation ).rejects.toThrow( 'Your team only allows restricted sites.' );
			expect( fetch.mock.calls.some( ( [ , options ] ) => options.method === 'POST' ) ).toBe(
				false
			);
			return;
		}
		await expect( creation ).resolves.toMatchObject( { id: 'spc_1' } );
		const post = fetch.mock.calls.find( ( [ , options ] ) => options.method === 'POST' );
		expect( post?.[ 0 ].pathname ).toBe( '/v1/spaces' );
		expect( JSON.parse( post?.[ 1 ].body as string ) ).toEqual( {
			teamId: 'team',
			title: 'Example',
			access,
			capabilities: [ 'optional_access' ],
		} );
	}
);

it( 'creates a Space in the team the user picked', async () => {
	const fetch = vi.fn( async ( url: URL, _options: RequestInit ) => {
		if ( url.pathname === '/v1/teams' ) {
			return Response.json( {
				data: [
					{ id: 'agency', name: 'Agency' },
					{ id: 'mine', name: 'Mine' },
				],
			} );
		}
		if ( url.pathname.endsWith( '/access/defaults' ) ) {
			return Response.json( { data: { privateSpacesOnly: false } } );
		}
		return Response.json( { data: { space: { id: 'spc_1', title: 'Example', teamId: 'mine' } } } );
	} );
	vi.stubGlobal( 'fetch', fetch );

	await spacefastServices.sites!.create!(
		{ apiKey: 'test' },
		{ name: 'Example', input: { team: 'mine' } }
	);
	expect( fetch ).toHaveBeenCalledWith(
		expect.objectContaining( { pathname: '/v1/teams/mine/access/defaults' } ),
		expect.anything()
	);
	const post = fetch.mock.calls.find( ( [ , options ] ) => options.method === 'POST' );
	expect( JSON.parse( post?.[ 1 ].body as string ) ).toMatchObject( { teamId: 'mine' } );
} );
