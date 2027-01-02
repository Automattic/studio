import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectError, NotConnectedError } from '../../errors';
import { getDefaultAiModel } from '../../models';
import { openaiAccount } from '../account';
import { openaiAi } from '../ai';
import { openaiConfigSchema, type OpenaiConfig } from '../config';
import { openaiProvider } from '../descriptor';

const tokens = {
	access_token: 'access-2',
	refresh_token: 'refresh-2',
	id_token: `header.${ btoa( JSON.stringify( { email: 'me@example.com' } ) ) }.signature`,
	expires_in: 3600,
	scope: 'openid email resource.invoke chatgpt.tokens.use.direct',
};
const json = ( status: number, body: unknown = {} ) =>
	new Response( JSON.stringify( body ), { status } );

const config = ( expiresIn: number ): OpenaiConfig => ( {
	method: 'chatgpt',
	clientId: 'oaiapp_1',
	accessToken: 'old-access',
	refreshToken: 'refresh-1',
	accessTokenExpiresAt: Date.now() + expiresIn,
} );

describe( 'openai account', () => {
	const fetchMock = vi.fn();

	beforeEach( () => {
		vi.stubGlobal( 'fetch', fetchMock );
	} );

	afterEach( () => {
		fetchMock.mockReset();
		vi.unstubAllGlobals();
	} );

	it( 'registers Studio as an agent on the first sign-in, then reuses its client', async () => {
		const redirectUri = 'http://127.0.0.1:5000/auth/callback';
		const params = async ( remembered?: Record< string, string > ) =>
			Object.fromEntries(
				new URL(
					(
						await openaiAccount.start!( 'chatgpt', { redirectUri, hostId: 'host', remembered } )
					).url
				).searchParams
			);

		await expect( params() ).resolves.toMatchObject( {
			client_id: 'dynamic_agent_client',
			agent_name_hint: 'WordPress Studio',
			ext_agent_host_id: 'urn:uuid:host',
			redirect_uri: redirectUri,
			resource: 'https://api.openai.com/v1',
			code_challenge_method: 'S256',
		} );
		const again = await params( { clientId: 'oaiapp_1', redirectPath: '/auth/callback' } );
		expect( again ).toMatchObject( { client_id: 'oaiapp_1' } );
		expect( again ).not.toHaveProperty( 'agent_name_hint' );
	} );

	it( 'registers a new client when the saved one is bound to another callback path', async () => {
		const start = ( remembered: Record< string, string > ) =>
			openaiAccount.start!( 'chatgpt', {
				redirectUri: 'http://127.0.0.1:5000/auth/callback',
				hostId: 'host',
				remembered,
			} );
		const saved: Record< string, string >[] = [
			{ clientId: 'oaiapp_1' },
			{ clientId: 'oaiapp_1', redirectPath: '/auth/callback/attempt-1' },
		];
		for ( const remembered of saved ) {
			const { url, handoff } = await start( remembered );
			expect( new URL( url ).searchParams.get( 'client_id' ) ).toBe( 'dynamic_agent_client' );
			expect( handoff ).not.toHaveProperty( 'clientId' );
		}
	} );

	it( 'exchanges the code for the client OpenAI registered, and needs plan sharing', async () => {
		const input = {
			code: 'code',
			client_id: 'oaiapp_1',
			verifier: 'v',
			redirectUri: 'http://127.0.0.1:5000/auth/callback',
		};
		fetchMock.mockResolvedValueOnce( json( 200, tokens ) );

		await expect( openaiAccount.connect( 'chatgpt', input ) ).resolves.toMatchObject( {
			clientId: 'oaiapp_1',
			redirectPath: '/auth/callback',
			accessToken: 'access-2',
			email: 'me@example.com',
		} );
		expect( String( fetchMock.mock.calls[ 0 ][ 1 ].body ) ).toContain( 'client_id=oaiapp_1' );

		fetchMock.mockResolvedValueOnce( json( 200, { ...tokens, scope: 'openid email' } ) );
		await expect( openaiAccount.connect( 'chatgpt', input ) ).rejects.toBeInstanceOf(
			ConnectError
		);
	} );

	describe( 'the models a ChatGPT sign-in saves', () => {
		const signInWithModels = async ( ...slugs: string[] ) => {
			fetchMock.mockResolvedValueOnce( json( 200, tokens ) );
			fetchMock.mockResolvedValueOnce(
				json( 200, { models: slugs.map( ( slug ) => ( { slug, visibility: 'list' } ) ) } )
			);
			const saved = await openaiAccount.connect( 'chatgpt', {
				code: 'code',
				client_id: 'oaiapp_1',
				verifier: 'v',
				redirectUri: 'http://127.0.0.1:5000/auth/callback',
			} );
			return openaiProvider.account!.describe( saved );
		};

		it( 'starts a plan that only has Luna on Luna', async () => {
			const account = await signInWithModels( 'gpt-5.3-codex', 'gpt-6-luna' );

			expect( account.models?.map( ( { id } ) => id ) ).toEqual( [ 'gpt-6-luna' ] );
			expect( getDefaultAiModel( 'openai', { account: { connected: true, ...account } } ) ).toBe(
				'gpt-6-luna'
			);
		} );

		it( 'leaves out only the listed models the plan lacks', async () => {
			const account = await signInWithModels( 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6-luna' );

			expect( account.models?.map( ( { id } ) => id ).sort() ).toEqual( [
				'gpt-6.1-terra',
				'gpt-6.2-sol',
			] );
		} );

		it( 'saves none when the plan has every model Studio lists', async () => {
			const account = await signInWithModels( 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra' );

			expect( account.models ).toBeUndefined();
		} );
	} );

	it( 'names the model a ChatGPT plan doesn’t include', async () => {
		const { rewriteError } = await openaiAi.model( config( 60_000 ), 'gpt-6.1-terra', {} );

		expect(
			rewriteError!(
				"OpenAI API error: The 'gpt-6.1-terra' model is not supported when using Codex with a ChatGPT account."
			)
		).toBe(
			'Your ChatGPT plan doesn’t include GPT-6.1 Terra. Pick another model, or add one in Manage models.'
		);
	} );

	it( 'renews a token only when it is about to expire', async () => {
		await expect( openaiAccount.refresh!( config( 60 * 60_000 ) ) ).resolves.toBeUndefined();
		expect( fetchMock ).not.toHaveBeenCalled();

		fetchMock.mockResolvedValueOnce( json( 200, tokens ) );

		await expect( openaiAccount.refresh!( config( 60_000 ) ) ).resolves.toMatchObject( {
			accessToken: 'access-2',
			refreshToken: 'refresh-2',
		} );
		expect( String( fetchMock.mock.calls[ 0 ][ 1 ].body ) ).toContain( 'refresh_token=refresh-1' );
	} );

	it( 'keeps the saved models when it renews a token', async () => {
		const models = [ { id: 'gpt-6-luna' as const, label: 'GPT-6 Luna' } ];
		fetchMock.mockResolvedValueOnce( json( 200, tokens ) );

		await expect(
			openaiAccount.refresh!( { ...config( 60_000 ), models } )
		).resolves.toMatchObject( { accessToken: 'access-2', models } );
	} );

	it( 'asks to sign in again when OpenAI rejects the refresh token', async () => {
		fetchMock.mockResolvedValueOnce( json( 401 ) );

		await expect( openaiAccount.refresh!( config( 0 ) ) ).rejects.toBeInstanceOf(
			NotConnectedError
		);
	} );

	it( 'connects models over the public API with the access token', async () => {
		await expect( openaiAi.model( config( 60_000 ), 'gpt-6.2-sol', {} ) ).resolves.toMatchObject( {
			piProvider: 'openai',
			apiKey: 'old-access',
			model: {
				id: 'gpt-6.2-sol',
				api: 'openai-responses',
				baseUrl: 'https://api.openai.com/v1',
				contextWindow: 200_000,
				maxTokens: 32_000,
			},
		} );
		await expect( openaiAi.model( undefined, 'gpt-6.2-sol', {} ) ).rejects.toBeInstanceOf(
			NotConnectedError
		);
	} );

	it( 'still loads a ChatGPT sign-in saved before API keys', () => {
		const saved = config( 0 );
		expect( openaiConfigSchema.parse( saved ) ).toEqual( saved );
		expect( openaiProvider.account!.describe( saved ) ).toMatchObject( {
			method: 'chatgpt',
			note: 'Using ChatGPT plan',
		} );
	} );

	describe( 'with an API key', () => {
		const apiKey: OpenaiConfig = { method: 'api-key', apiKey: 'sk-proj-abcdefghijklmnop1234' };

		it( 'saves a key OpenAI accepts, or can’t check, and refuses one it rejects', async () => {
			fetchMock.mockResolvedValueOnce( json( 200 ) );
			await expect(
				openaiAccount.connect( 'api-key', { apiKey: ` ${ apiKey.apiKey } ` } )
			).resolves.toEqual( apiKey );
			expect( fetchMock.mock.calls[ 0 ][ 0 ] ).toBe( 'https://api.openai.com/v1/models' );
			expect( fetchMock.mock.calls[ 0 ][ 1 ].headers ).toEqual( {
				Authorization: `Bearer ${ apiKey.apiKey }`,
			} );

			fetchMock.mockRejectedValueOnce( new TypeError( 'offline' ) );
			await expect( openaiAccount.connect( 'api-key', { apiKey: 'sk-1' } ) ).resolves.toEqual( {
				method: 'api-key',
				apiKey: 'sk-1',
			} );

			fetchMock.mockResolvedValueOnce( json( 401 ) );
			await expect( openaiAccount.connect( 'api-key', { apiKey: 'sk-bad' } ) ).rejects.toThrow(
				'OpenAI rejected this API key'
			);
		} );

		it( 'saves only the listed models a restricted key may use', async () => {
			fetchMock.mockImplementation( async () =>
				json( 200, { data: [ { id: 'gpt-6-luna' }, { id: 'gpt-6.2-sol' } ] } )
			);
			await expect(
				openaiAccount.connect( 'api-key', { apiKey: apiKey.apiKey } )
			).resolves.toMatchObject( { models: [ { id: 'gpt-6.2-sol' } ] } );
		} );

		it( 'refuses an Anthropic key without checking it', async () => {
			await expect(
				openaiAccount.connect( 'api-key', { apiKey: 'sk-ant-api03-key' } )
			).rejects.toBeInstanceOf( ConnectError );
			expect( fetchMock ).not.toHaveBeenCalled();
		} );

		it( 'never renews, and shows the key’s ends without a plan', async () => {
			await expect( openaiAccount.refresh!( apiKey ) ).resolves.toBeUndefined();
			expect( fetchMock ).not.toHaveBeenCalled();
			expect( openaiProvider.account!.describe( apiKey ) ).toEqual( {
				method: 'api-key',
				summary: 'sk-proj-abcdefgh...1234',
			} );
			expect( openaiProvider.account!.remember!( apiKey ) ).toBeUndefined();
		} );

		it( 'connects models with the key', async () => {
			await expect( openaiAi.model( apiKey, 'gpt-6.1-terra', {} ) ).resolves.toMatchObject( {
				piProvider: 'openai',
				apiKey: apiKey.apiKey,
				model: { id: 'gpt-6.1-terra', baseUrl: 'https://api.openai.com/v1' },
			} );
		} );

		it( 'generates images with the key, and not with a ChatGPT plan', async () => {
			const webp = btoa( 'RIFF\0\0\0\0WEBP' );
			fetchMock.mockResolvedValueOnce( json( 200, { data: [ { b64_json: webp } ] } ) );

			const [ result ] = await openaiAi.generateImages!( apiKey, [
				{ prompt: 'A lake', aspectRatio: 'portrait' },
			] );

			expect( result.ok ).toBe( true );
			const [ url, init ] = fetchMock.mock.calls[ 0 ];
			expect( url ).toBe( 'https://api.openai.com/v1/images/generations' );
			expect( init.headers.authorization ).toBe( `Bearer ${ apiKey.apiKey }` );
			expect( JSON.parse( init.body ) ).toMatchObject( {
				model: 'gpt-image-2.6-flare',
				size: '1024x1536',
				output_format: 'webp',
			} );
			expect( openaiProvider.ai!.generatesImages!( apiKey ) ).toBe( true );
			expect( openaiProvider.ai!.generatesImages!( config( 0 ) ) ).toBe( false );
		} );
	} );
} );
