import { ConnectError, type ConnectContext, type ProviderServices } from '@studio/providers';
import { describe, expect, it, vi } from 'vitest';
import { connectProvider } from '@studio/common/lib/ai-settings';
import {
	cancelProviderConnect,
	startProviderConnect,
	receiveRedirect,
	deliverProviderDeeplink,
} from '@studio/common/lib/provider-connect';

vi.mock( '@studio/common/lib/provider-config', () => ( {
	readSignInContext: async () => ( { hostId: 'host-1', remembered: { clientId: 'saved' } } ),
	writeProviderConfig: async ( _id: string, _config: unknown, beforeSave?: () => void ) =>
		beforeSave?.(),
	readProviderConfig: async () => undefined,
	readSelectedProvider: async () => undefined,
	writeSelectedProvider: async () => undefined,
} ) );

// A provider whose site sends the browser straight back with `query`.
function providerRedirecting( query: string ) {
	const connect = vi.fn( async ( _method: string, input: Record< string, string > ) => input );
	const services = {
		id: 'openai',
		account: {
			start: async ( _method: string, { redirectUri, remembered }: ConnectContext ) => ( {
				url: `${ redirectUri }?${ query }`,
				handoff: { state: 'state-1', verifier: 'verifier-1', ...remembered },
			} ),
			connect,
		},
	} as unknown as ProviderServices;
	return { services, connect };
}

async function signIn( query: string, pasteUrl?: () => Promise< string > ) {
	const { services, connect } = providerRedirecting( query );
	const { url, handoff } = await startProviderConnect( services, 'chatgpt' );
	if ( ! pasteUrl ) {
		void fetch( url );
	}
	await connectProvider( services, 'chatgpt', handoff, { pasteUrl } );
	return connect.mock.calls[ 0 ][ 1 ];
}

describe( 'loopback sign-in', () => {
	it( 'listens on a free port, and hands the redirect to the provider with its handoff', async () => {
		const { services } = providerRedirecting( '' );
		const { url } = await startProviderConnect( services, 'chatgpt' );
		expect( url ).toMatch( /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback\/[\w-]+\?$/ );

		await expect( signIn( 'code=abc&state=state-1' ) ).resolves.toMatchObject( {
			clientId: 'saved',
			code: 'abc',
			state: 'state-1',
			verifier: 'verifier-1',
		} );
	} );

	it( 'refuses a redirect for another attempt', async () => {
		await expect( signIn( 'code=abc&state=other' ) ).rejects.toBeInstanceOf( ConnectError );
	} );

	it( 'takes the address the browser landed on, when pasted', async () => {
		const { services, connect } = providerRedirecting( '' );
		const { url, handoff } = await startProviderConnect( services, 'chatgpt' );
		const pasted = async () => `${ url }code=pasted&state=state-1`;
		await connectProvider( services, 'chatgpt', handoff, { pasteUrl: pasted } );
		expect( connect.mock.calls[ 0 ][ 1 ] ).toMatchObject( {
			code: 'pasted',
			verifier: 'verifier-1',
		} );
	} );

	it( 'refuses a pasted address for another attempt', async () => {
		await expect(
			signIn( '', async () => 'http://127.0.0.1:1/auth/callback?code=pasted&state=state-1' )
		).rejects.toBeInstanceOf( ConnectError );
	} );
} );

describe( 'loopback sign-in without state', () => {
	function provider() {
		const connect = vi.fn( async ( _method: string, input: Record< string, string > ) => input );
		const services = {
			id: 'openrouter',
			account: {
				start: async ( _method: string, { redirectUri }: ConnectContext ) => ( {
					url: `https://openrouter.example/auth?callback_url=${ redirectUri }`,
					handoff: { verifier: 'own-verifier' },
				} ),
				connect,
			},
		} as unknown as ProviderServices;
		return { services, connect };
	}

	function callbackOf( url: string ) {
		return new URL( new URL( url ).searchParams.get( 'callback_url' )! );
	}

	it( 'answers only on the path it gave the provider', async () => {
		const { services, connect } = provider();
		const { url, handoff } = await startProviderConnect( services, 'sign-in' );
		const callback = callbackOf( url );

		const guessed = await fetch(
			`${ callback.origin }/auth/callback?code=theirs&verifier=their-verifier`
		);
		expect( guessed.status ).toBe( 404 );

		const connecting = connectProvider( services, 'sign-in', handoff );
		await fetch( `${ callback }?code=mine` );
		await connecting;
		expect( connect ).toHaveBeenCalledTimes( 1 );
		expect( connect.mock.calls[ 0 ][ 1 ] ).toMatchObject( {
			code: 'mine',
			verifier: 'own-verifier',
		} );
	} );

	it( 'keeps its own verifier when the redirect names another', async () => {
		const { services, connect } = provider();
		const { url, handoff } = await startProviderConnect( services, 'sign-in' );
		const connecting = connectProvider( services, 'sign-in', handoff );
		await fetch( `${ callbackOf( url ) }?code=mine&verifier=their-verifier&attemptId=x` );
		await connecting;
		expect( connect.mock.calls[ 0 ][ 1 ] ).toMatchObject( {
			code: 'mine',
			verifier: 'own-verifier',
			attemptId: handoff.attemptId,
		} );
	} );
} );

it( 'refuses to save a device approval after its attempt is cancelled', async () => {
	let finish!: ( config: Record< string, string > ) => void;
	const approval = new Promise< Record< string, string > >( ( resolve ) => {
		finish = resolve;
	} );
	const services = {
		id: 'xai',
		account: {
			start: async () => ( { url: 'https://example.test', handoff: {} } ),
			connect: () => approval,
		},
	} as unknown as ProviderServices;
	const { handoff } = await startProviderConnect( services, 'grok' );
	const connecting = connectProvider( services, 'grok', handoff );
	const rejected = expect( connecting ).rejects.toThrow( 'This sign-in is no longer active.' );
	cancelProviderConnect( 'xai', handoff.attemptId );
	finish( { accessToken: 'late-token' } );
	await rejected;
} );

it( 'invalidates an earlier device attempt when sign-in starts again', async () => {
	const services = {
		id: 'xai',
		account: {
			start: async () => ( { url: 'https://example.test', handoff: {} } ),
			connect: vi.fn(),
		},
	} as unknown as ProviderServices;
	const first = await startProviderConnect( services, 'grok' );
	const second = await startProviderConnect( services, 'grok' );
	await expect( connectProvider( services, 'grok', first.handoff ) ).rejects.toThrow(
		'This sign-in is no longer active.'
	);
	expect( services.account!.connect ).not.toHaveBeenCalled();
	cancelProviderConnect( 'xai', second.handoff.attemptId );
} );

describe( 'registered Spacefast redirects', () => {
	const services = {
		id: 'spacefast',
		account: {
			start: async ( _method: string, { redirectUri }: ConnectContext ) => ( {
				url: redirectUri!,
				handoff: { state: 'current', verifier: 'private' },
			} ),
			connect: async () => ( {} ),
		},
	} satisfies ProviderServices;

	it( 'keeps the verifier on the host and ignores a stale browser callback', async () => {
		const { url, handoff } = await startProviderConnect( services, 'sign-in' );
		expect( handoff ).toEqual( { attemptId: expect.any( String ) } );
		expect( url ).toMatch( /^http:\/\/127\.0\.0\.1:\d+\/auth\/spacefast$/ );
		const result = receiveRedirect( 'spacefast', handoff );
		expect( ( await fetch( url + '?code=old&state=old' ) ).status ).toBe( 404 );
		await fetch( url + '?code=approved&state=current&verifier=wrong' );
		await expect( result ).resolves.toMatchObject( { code: 'approved', verifier: 'private' } );
		cancelProviderConnect( 'spacefast' );
	} );

	it( 'only accepts the active desktop callback and reports a denial once', async () => {
		const uri = 'wp-studio://auth/spacefast';
		const { handoff } = await startProviderConnect( services, 'sign-in', uri );
		deliverProviderDeeplink( 'spacefast', new URL( uri + '?state=old&code=wrong' ) );
		deliverProviderDeeplink( 'spacefast', new URL( uri + '?state=current&error=access_denied' ) );
		await expect( receiveRedirect( 'spacefast', handoff ) ).rejects.toMatchObject( {
			reason: 'denied',
		} );
		await expect( receiveRedirect( 'spacefast', handoff ) ).rejects.toThrow(
			'Start signing in again.'
		);
		cancelProviderConnect( 'spacefast' );
	} );
} );
