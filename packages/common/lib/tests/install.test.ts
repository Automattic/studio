import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readConfig, updateConfig } from '../config/store';
import { getOrCreateAnalyticsInstallId, identifyTracksEvent } from '../install';

async function setUp( {
	loggedIn = true,
	expired = false,
	noticeSeen = true,
}: { loggedIn?: boolean; expired?: boolean; noticeSeen?: boolean } = {} ) {
	await updateConfig( ( { providers, preferences } ) => {
		if ( loggedIn ) {
			providers.configs.wpcom = {
				token: 'token',
				expiresAt: Date.now() + ( expired ? -60_000 : 60_000 ),
				user: { id: 123, email: 'user@example.com', displayName: 'User' },
			};
		}
		if ( noticeSeen ) {
			preferences.usageNoticeSeen = true;
		}
	} );
}

let configDir: string;

beforeEach( () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-install-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
} );

afterEach( () => {
	delete process.env.DEV_CONFIG_DIR;
	rmSync( configDir, { recursive: true, force: true } );
} );

it( 'mints the analytics install id once, even for concurrent callers', async () => {
	const ids = await Promise.all( [
		getOrCreateAnalyticsInstallId(),
		getOrCreateAnalyticsInstallId(),
	] );

	expect( ids[ 0 ] ).toBeTruthy();
	expect( ids[ 1 ] ).toBe( ids[ 0 ] );
	expect( ( await readConfig() ).install.analyticsId ).toBe( ids[ 0 ] );
	expect( await getOrCreateAnalyticsInstallId() ).toBe( ids[ 0 ] );
} );

it( 'attributes events to the WordPress.com user once the usage notice is seen, without the install id', async () => {
	const installId = await getOrCreateAnalyticsInstallId();
	await setUp();

	const { identity, props } = await identifyTracksEvent( { channel: 'studio-ui' } );

	expect( identity ).toEqual( { type: 'wpcom:user_id', id: '123' } );
	expect( props.channel ).toBe( 'studio-ui' );
	expect( props.install_key ).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
	);
	expect( JSON.stringify( { identity, props } ) ).not.toContain( installId );
} );

it( 'puts the same install_key on anonymous and linked events so a funnel can join them', async () => {
	await setUp( { loggedIn: false, noticeSeen: false } );
	const anonymous = await identifyTracksEvent( { channel: 'studio-ui', install_key: 'caller' } );
	await setUp();
	const linked = await identifyTracksEvent( { channel: 'studio-ui' } );

	expect( anonymous.identity.type ).toBe( 'anon' );
	expect( linked.identity.type ).toBe( 'wpcom:user_id' );
	expect( anonymous.props.install_key ).toBe( linked.props.install_key );
	expect( anonymous.props.install_key ).not.toBe( 'caller' );
	expect( anonymous.props.install_key ).not.toBe( anonymous.identity.id );
	expect( JSON.stringify( linked ) ).not.toContain( anonymous.identity.id );
} );

it( 'keeps the same install_key after logout and after signing in to another account', async () => {
	await setUp();
	const firstAccount = await identifyTracksEvent( {} );

	await updateConfig( ( { providers } ) => {
		delete providers.configs.wpcom;
	} );
	const loggedOut = await identifyTracksEvent( {} );

	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = {
			token: 'token',
			expiresAt: Date.now() + 60_000,
			user: { id: 456, email: 'other@example.com', displayName: 'Other' },
		};
	} );
	const secondAccount = await identifyTracksEvent( {} );

	expect( loggedOut.identity.type ).toBe( 'anon' );
	expect( secondAccount.identity ).toEqual( { type: 'wpcom:user_id', id: '456' } );
	expect( loggedOut.props.install_key ).toBe( firstAccount.props.install_key );
	expect( secondAccount.props.install_key ).toBe( firstAccount.props.install_key );
} );

it( 'gives two installs different install keys', async () => {
	const first = await identifyTracksEvent( {} );
	rmSync( configDir, { recursive: true, force: true } );
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-install-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
	const second = await identifyTracksEvent( {} );

	expect( second.identity.id ).not.toBe( first.identity.id );
	expect( second.props.install_key ).not.toBe( first.props.install_key );
} );

it( 'keeps events anonymous when logged out', async () => {
	await setUp( { loggedIn: false } );

	const { identity } = await identifyTracksEvent( {} );

	expect( identity ).toEqual( { type: 'anon', id: ( await readConfig() ).install.analyticsId } );
} );

it( 'keeps events anonymous when the token has expired', async () => {
	await setUp( { expired: true } );

	const { identity } = await identifyTracksEvent( {} );

	expect( identity ).toEqual( { type: 'anon', id: await getOrCreateAnalyticsInstallId() } );
} );

it( 'keeps logged-in events anonymous until the usage notice is seen', async () => {
	await setUp( { noticeSeen: false } );

	const { identity } = await identifyTracksEvent( {} );

	expect( identity ).toEqual( { type: 'anon', id: await getOrCreateAnalyticsInstallId() } );
} );

it( 'gives logged-in events their own join ids, so they never join the anonymous ones', async () => {
	const props = {
		site_id: 'site-uuid',
		journey_id: 'journey-uuid',
		ai_session_id: 'session-uuid',
		journey_started_at: 1700000000000,
		channel: 'studio-ui',
	};

	const anonymous = await identifyTracksEvent( props );
	await setUp();
	const first = await identifyTracksEvent( props );
	const second = await identifyTracksEvent( props );

	expect( anonymous.props ).toEqual( { ...props, install_key: anonymous.props.install_key } );
	expect( first.props.install_key ).toBe( anonymous.props.install_key );
	expect( first.props.channel ).toBe( 'studio-ui' );
	expect( first.props ).not.toHaveProperty( 'journey_started_at' );
	for ( const prop of [ 'site_id', 'journey_id', 'ai_session_id' ] as const ) {
		expect( first.props[ prop ] ).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
		);
		expect( first.props[ prop ] ).not.toBe( props[ prop ] );
		expect( second.props[ prop ] ).toBe( first.props[ prop ] );
	}
	const key = ( await readConfig() ).install.accountTracksKey;
	expect( key ).toBeTruthy();
	expect( JSON.stringify( first ) ).not.toContain( key );
} );

it( 'keeps tour activity before sign-in separate from the signed-in attempt', async () => {
	await setUp( { loggedIn: false } );
	const props = { attempt_id: 'tour-uuid' };
	const before = await identifyTracksEvent( props );
	await setUp();
	const after = await identifyTracksEvent( props );
	const later = await identifyTracksEvent( props );
	expect( before.identity.type ).toBe( 'anon' );
	expect( before.props.attempt_id ).toBe( props.attempt_id );
	expect( after.identity.type ).toBe( 'wpcom:user_id' );
	expect( after.props.attempt_id ).not.toBe( before.props.attempt_id );
	expect( later.props.attempt_id ).toBe( after.props.attempt_id );
} );

it( 'gives each account its own join ids, so two accounts on one computer never join', async () => {
	await setUp();
	const props = { site_id: 'site-uuid', attempt_id: 'tour-uuid' };

	const first = await identifyTracksEvent( props );
	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = {
			token: 'token',
			expiresAt: Date.now() + 60_000,
			user: { id: 456, email: 'other@example.com', displayName: 'Other' },
		};
	} );
	const other = await identifyTracksEvent( props );

	expect( other.identity ).toEqual( { type: 'wpcom:user_id', id: '456' } );
	expect( other.props.site_id ).not.toBe( first.props.site_id );
	expect( other.props.site_id ).not.toBe( props.site_id );
	expect( other.props.attempt_id ).not.toBe( first.props.attempt_id );
	expect( other.props.install_key ).toBe( first.props.install_key );
} );
