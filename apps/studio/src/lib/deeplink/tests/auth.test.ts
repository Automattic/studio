/**
 * @vitest-environment node
 */
import { dialog } from 'electron';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAuthToken } from '@studio/common/lib/auth-token';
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

	describe( 'refuses a link that does not answer a sign-in started in Studio', () => {
		beforeEach( () => {
			mockMe( { ID: 666, email: 'attacker@example.com', display_name: 'Attacker' } );
		} );

		const expectIgnored = async () => {
			expect( fetch ).not.toHaveBeenCalled();
			await expectErrorDialog( 'This sign-in link is no longer valid' );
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
			expect( dialog.showMessageBox ).not.toHaveBeenCalled();
			await expect( readAuthToken() ).resolves.toMatchObject( { accessToken: 'mock-token' } );
		} );
	} );
} );
