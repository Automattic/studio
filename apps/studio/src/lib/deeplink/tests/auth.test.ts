/**
 * @vitest-environment node
 */
import { dialog } from 'electron';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAuthToken } from '@studio/common/lib/auth-token';
import * as store from '@studio/common/lib/config/store';
import {
	startProviderConnect,
	receiveRedirect,
	cancelProviderConnect,
} from '@studio/common/lib/provider-connect';
import { getProviderServices } from '@studio/providers/services';
import { vi } from 'vitest';
import { sendIpcEventToRenderer } from 'src/ipc-utils';
import { __resetPendingAuthContext, setPendingAuthContext } from 'src/lib/auth-tracks-context';
import { handleAuthDeeplink } from 'src/lib/deeplink/handlers/auth';
import { recordTracksEvent, TRACKS_EVENTS } from 'src/lib/tracks';

// The account WordPress.com's `/me` answers with, or the error it fails with.
const mockMe = ( me: object | Error ) =>
	vi.stubGlobal(
		'fetch',
		me instanceof Error
			? vi.fn().mockRejectedValue( me )
			: vi.fn().mockResolvedValue( { ok: true, json: async () => me } )
	);

vi.mock( 'atomically', async ( importOriginal ) => importOriginal() );
vi.mock( 'src/ipc-utils' );
vi.mock( 'src/main-window' );
vi.mock( 'src/lib/tracks', async ( importActual ) => {
	const actual = await importActual< typeof import('src/lib/tracks') >();
	return { ...actual, recordTracksEvent: vi.fn() };
} );

describe( 'handleAuthDeeplink', () => {
	// The `state` of a sign-in this app started, which the callback must carry back.
	const startSignIn = () => setPendingAuthContext( 'settings', 'existing' ).auth_attempt_id;

	beforeEach( () => {
		vi.clearAllMocks();
		__resetPendingAuthContext();
		process.env.DEV_CONFIG_DIR = mkdtempSync( path.join( os.tmpdir(), 'studio-auth-deeplink-' ) );
	} );

	afterEach( () => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		rmSync( process.env.DEV_CONFIG_DIR!, { recursive: true, force: true } );
		delete process.env.DEV_CONFIG_DIR;
	} );

	it( 'returns a Spacefast approval to its own attempt without consuming a WordPress.com sign-in', async () => {
		const wpcomState = startSignIn();
		vi.stubGlobal( 'fetch', async () => Response.json( { client_id: 'studio' }, { status: 201 } ) );
		const uri = 'wp-studio://auth/spacefast';
		const { url, handoff } = await startProviderConnect(
			getProviderServices( 'spacefast' ),
			'sign-in',
			uri
		);
		const state = new URL( url ).searchParams.get( 'state' );
		await handleAuthDeeplink( new URL( `${ uri }?code=wrong&state=${ wpcomState }` ) );
		await handleAuthDeeplink( new URL( `${ uri }?code=approved&state=${ state }` ) );
		await expect( receiveRedirect( 'spacefast', handoff ) ).resolves.toMatchObject( {
			code: 'approved',
			redirectUri: uri,
		} );
		cancelProviderConnect( 'spacefast' );
		await expect( readAuthToken() ).resolves.toBeNull();
		mockMe( { ID: 123, email: 'user@example.com', display_name: 'Test User' } );
		await handleAuthDeeplink(
			new URL( `wp-studio://auth#access_token=mock-token&expires_in=3600&state=${ wpcomState }` )
		);
		await expect( readAuthToken() ).resolves.toMatchObject( { id: 123 } );
	} );

	it( 'should handle successful authentication', async () => {
		mockMe( { ID: 123, email: 'user@example.com', display_name: 'Test User' } );

		const url = new URL(
			`wp-studio://auth#access_token=mock-token&expires_in=3600&state=${ startSignIn() }`
		);
		await handleAuthDeeplink( url );

		expect( sendIpcEventToRenderer ).toHaveBeenCalledWith( 'auth-updated', {
			token: expect.objectContaining( {
				accessToken: 'mock-token',
				expiresIn: 3600,
				id: 123,
				email: 'user@example.com',
				displayName: 'Test User',
			} ),
		} );
		await expect( readAuthToken() ).resolves.toMatchObject( {
			accessToken: 'mock-token',
			id: 123,
		} );
	} );

	const expectErrorDialog = async ( message: string ) => {
		expect( dialog.showMessageBox ).toHaveBeenCalledWith(
			undefined,
			expect.objectContaining( { type: 'error', message } )
		);
		expect( sendIpcEventToRenderer ).not.toHaveBeenCalled();
		await expect( readAuthToken() ).resolves.toBeNull();
	};

	it( 'shows "Authorization denied" when the user denies access on WordPress.com', async () => {
		await handleAuthDeeplink(
			new URL( `wp-studio://auth#error=access_denied&state=${ startSignIn() }` )
		);

		await expectErrorDialog( 'Authorization denied' );
	} );

	it( 'shows "Authentication error" for an invalid token response', async () => {
		await handleAuthDeeplink(
			new URL(
				`wp-studio://auth#access_token=mock-token&expires_in=invalid&state=${ startSignIn() }`
			)
		);

		await expectErrorDialog( 'Authentication error' );
	} );

	describe( 'ignores a link that does not answer a sign-in started in Studio', () => {
		beforeEach( () => {
			mockMe( { ID: 666, email: 'attacker@example.com', display_name: 'Attacker' } );
		} );

		const expectIgnored = async () => {
			expect( fetch ).not.toHaveBeenCalled();
			expect( sendIpcEventToRenderer ).not.toHaveBeenCalled();
			expect( dialog.showMessageBox ).not.toHaveBeenCalled();
			expect( recordTracksEvent ).not.toHaveBeenCalled();
			await expect( readAuthToken() ).resolves.toBeNull();
		};

		it( 'without a state', async () => {
			await handleAuthDeeplink(
				new URL( 'wp-studio://auth#access_token=attacker-token&expires_in=3600' )
			);
			await expectIgnored();
		} );

		it( 'with an unknown state', async () => {
			startSignIn();
			await handleAuthDeeplink(
				new URL( 'wp-studio://auth#access_token=attacker-token&expires_in=3600&state=guess' )
			);
			await expectIgnored();
		} );

		it( 'with a state that was already used', async () => {
			const state = startSignIn();
			mockMe( { ID: 123, email: 'user@example.com', display_name: 'Test User' } );
			await handleAuthDeeplink(
				new URL( `wp-studio://auth#access_token=mock-token&expires_in=3600&state=${ state }` )
			);
			vi.clearAllMocks();
			mockMe( { ID: 666, email: 'attacker@example.com', display_name: 'Attacker' } );

			await handleAuthDeeplink(
				new URL( `wp-studio://auth#access_token=attacker-token&expires_in=3600&state=${ state }` )
			);

			expect( fetch ).not.toHaveBeenCalled();
			await expect( readAuthToken() ).resolves.toMatchObject( { accessToken: 'mock-token' } );
		} );
	} );

	describe( 'Tracks event', () => {
		let state: string | undefined;
		const successUrl = () =>
			new URL(
				`wp-studio://auth#access_token=mock-token&expires_in=3600${
					state ? '&state=' + state : ''
				}`
			);

		const lastAuthEventProps = () => {
			const calls = vi
				.mocked( recordTracksEvent )
				.mock.calls.filter( ( [ event ] ) => event === TRACKS_EVENTS.WPCOM_AUTH );
			return calls.at( -1 )?.[ 1 ];
		};

		beforeEach( () => {
			__resetPendingAuthContext();
			state = undefined;
			mockMe( { ID: 123, email: 'user@example.com', display_name: 'Test User' } );
		} );

		it( 'records a successful login with the initiating context', async () => {
			state = setPendingAuthContext( 'top_bar', 'existing' ).auth_attempt_id;

			await handleAuthDeeplink( successUrl() );

			expect( lastAuthEventProps() ).toMatchObject( {
				success: true,
				source: 'top_bar',
				account_type: 'existing',
			} );
		} );

		// `is_a11n` is derived from the stored token, so recording before the write would tag every
		// Automattician's login as `false`.
		it( 'records the success only after the token is stored', async () => {
			state = setPendingAuthContext( 'onboarding', 'new' ).auth_attempt_id;
			let storedWhenRecorded: unknown;
			vi.mocked( recordTracksEvent ).mockImplementation( async () => {
				storedWhenRecorded = store.readConfigSync().providers.configs.wpcom;
			} );

			await handleAuthDeeplink( successUrl() );

			expect( storedWhenRecorded ).toMatchObject( { token: 'mock-token' } );
		} );

		it( 'records a denied authorization as a failure', async () => {
			state = setPendingAuthContext( 'previews_tab', 'existing' ).auth_attempt_id;

			await handleAuthDeeplink(
				new URL( `wp-studio://auth#error=access_denied&state=${ state }` )
			);

			expect( lastAuthEventProps() ).toMatchObject( {
				success: false,
				source: 'previews_tab',
				account_type: 'existing',
				failure_reason: 'access_denied',
			} );
		} );

		it( 'classifies a missing token as a token error', async () => {
			state = setPendingAuthContext( 'settings', 'existing' ).auth_attempt_id;

			await handleAuthDeeplink( new URL( `wp-studio://auth#expires_in=0&state=${ state }` ) );

			expect( lastAuthEventProps() ).toMatchObject( {
				success: false,
				failure_reason: 'token_error',
			} );
		} );

		it( 'classifies a failing profile fetch', async () => {
			state = setPendingAuthContext( 'settings', 'existing' ).auth_attempt_id;
			mockMe( new Error( 'network down' ) );

			await handleAuthDeeplink( successUrl() );

			expect( lastAuthEventProps() ).toMatchObject( {
				success: false,
				failure_reason: 'profile_fetch_failed',
			} );
		} );

		// Same failure as the CLI's config-write case, so it must classify the same way — otherwise
		// `profile_fetch_failed` would mean two different things depending on channel.
		it( 'classifies a failure to store the token as unknown', async () => {
			state = setPendingAuthContext( 'settings', 'existing' ).auth_attempt_id;
			vi.spyOn( store, 'updateConfig' ).mockRejectedValue( new Error( 'disk full' ) );

			await handleAuthDeeplink( successUrl() );

			expect( lastAuthEventProps() ).toMatchObject( {
				success: false,
				failure_reason: 'unknown',
			} );
		} );
	} );
} );
