import { ConnectError } from '@studio/providers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createAuthAttempt,
	createAuthAttemptStore,
	getAuthFailureReason,
	getAuthTracksProps,
} from '../auth-tracks';

afterEach( () => vi.useRealTimers() );

describe( 'auth attempt attribution', () => {
	it( 'matches parallel returns by state, consumes once, and never guesses', () => {
		const store = createAuthAttemptStore();
		const first = createAuthAttempt( 'onboarding', true );
		const second = createAuthAttempt( 'settings', false );
		store.add( first );
		store.add( second );
		expect( store.take() ).toBeUndefined();
		expect( store.take( first.auth_attempt_id ) ).toEqual( first );
		expect( store.take( first.auth_attempt_id ) ).toBeUndefined();
		expect( store.take( second.auth_attempt_id ) ).toEqual( second );
	} );

	it( 'keeps an attempt however long the sign-in takes, until restarted', () => {
		vi.useFakeTimers();
		const store = createAuthAttemptStore();
		const attempt = createAuthAttempt( 'settings', false );
		store.add( attempt );
		vi.advanceTimersByTime( 60 * 60 * 1000 );
		expect( store.take( attempt.auth_attempt_id ) ).toEqual( attempt );
		store.add( attempt );
		store.clear();
		expect( store.take( attempt.auth_attempt_id ) ).toBeUndefined();
	} );

	it( 'keeps only bounded metadata and opaque IDs', () => {
		const attempt = createAuthAttempt( 'settings', true, {
			placement: 'settings_ai',
			intent: 'build',
			journey_id: crypto.randomUUID(),
			...{ email: 'private@example.com', token: 'secret' },
		} );
		expect( getAuthTracksProps( attempt ) ).toMatchObject( {
			placement: 'settings_ai',
			intent: 'build',
			auth_flow: 'signup',
			account_type: 'new',
		} );
		expect( JSON.stringify( getAuthTracksProps( attempt ) ) ).not.toMatch( /private|secret/ );
		expect( getAuthTracksProps() ).toEqual( { source: 'unknown' } );
		const shareAttempt = createAuthAttempt( 'previews_tab', true, {
			placement: 'share',
			intent: 'share',
		} );
		expect( getAuthTracksProps( shareAttempt ) ).toMatchObject( { auth_flow: 'signup' } );
		expect( getAuthTracksProps( shareAttempt ) ).not.toHaveProperty( 'account_type' );
	} );

	it( 'leaves the account type unknown when WordPress.com offers both choices', () => {
		const attempt = createAuthAttempt( 'settings', true, {
			placement: 'settings_account',
			intent: 'account',
			account_choice: 'browser',
		} );
		const props = getAuthTracksProps( attempt );
		expect( props ).toMatchObject( { auth_flow: 'signup', account_choice: 'browser' } );
		expect( props ).not.toHaveProperty( 'account_type' );
	} );

	it( 'classifies a failed sign-in for Tracks without its message', () => {
		expect( getAuthFailureReason( new ConnectError( 'x', 'denied' ) ) ).toBe( 'access_denied' );
		expect( getAuthFailureReason( new ConnectError( 'x' ) ) ).toBe( 'token_error' );
		expect( getAuthFailureReason( new ConnectError( 'x', 'unverified' ) ) ).toBe(
			'profile_fetch_failed'
		);
		expect( getAuthFailureReason( new Error( 'x' ) ) ).toBe( 'unknown' );
	} );
} );
