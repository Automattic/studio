import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONFIG_VERSION } from '@studio/common/lib/config/schema';
import { getConfigPath, readConfig } from '@studio/common/lib/config/store';
import * as defaultBrowser from '@studio/common/lib/user-settings/default-browser';
import { getMuPluginSettingsPath } from '@studio/common/lib/well-known-paths';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';

// Driven over HTTP: the request validation and the `null`-clears-a-preference
// wire contract are what the browser UI actually depends on.

let server: LocalServer;
let configDir: string;

function writeConfig( sections: Record< string, unknown > ): void {
	writeFileSync( getConfigPath(), JSON.stringify( { version: CONFIG_VERSION, ...sections } ) );
}

function writePreferences( preferences: Record< string, unknown > ): void {
	writeConfig( { preferences } );
}

async function readPreferences(): Promise< Record< string, unknown > > {
	return ( await readConfig() ).preferences;
}

const site = ( id: string, metadata: Record< string, unknown > = {} ) => ( {
	id,
	name: id,
	path: path.join( configDir, id ),
	port: 8881,
	phpVersion: '8.3',
	...metadata,
} );

async function getPreferences(): Promise< Record< string, unknown > > {
	const response = await fetch( `${ server.url }/api/user-preferences` );
	expect( response.status ).toBe( 200 );
	return response.json();
}

async function patchPreferences( body: unknown ): Promise< Response > {
	return fetch( `${ server.url }/api/user-preferences`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify( body ),
	} );
}

async function postSortOrder( body: unknown ): Promise< Response > {
	return fetch( `${ server.url }/api/sites/sort-order`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify( body ),
	} );
}

beforeEach( async () => {
	configDir = mkdtempSync( path.join( os.tmpdir(), 'studio-prefs-' ) );
	process.env.DEV_CONFIG_DIR = configDir;
	server = await startLocalServer( {
		cliBinary: path.join( os.tmpdir(), 'studio-test-cli.mjs' ),
		sessionsRoot: path.join( os.tmpdir(), 'studio-test-sessions' ),
		sitesRoot: path.join( os.tmpdir(), 'studio-test-sites' ),
		port: 0,
	} );
} );

afterEach( async () => {
	vi.restoreAllMocks();
	await server.close();
	delete process.env.DEV_CONFIG_DIR;
	rmSync( configDir, { recursive: true, force: true } );
} );

it( 'reports the host default browser alongside installed applications', async () => {
	vi.spyOn( defaultBrowser, 'detectDefaultBrowser' ).mockResolvedValue( {
		name: 'Safari',
		browser: 'safari',
	} );
	const response = await fetch( `${ server.url }/api/installed-apps` );
	expect( response.status ).toBe( 200 );
	expect( await response.json() ).toMatchObject( {
		terminal: true,
		defaultBrowser: { name: 'Safari', browser: 'safari' },
	} );
} );

describe( 'GET/PATCH /api/user-preferences', () => {
	it( 'shares an ordered browser toolbar preference and preserves an empty toolbar', async () => {
		expect( ( await getPreferences() ).previewToolbar ).toEqual( [ 'annotate' ] );
		const actions = [ 'device-toolbar', 'annotate' ];
		expect( ( await patchPreferences( { previewToolbar: actions } ) ).status ).toBe( 204 );
		expect( ( await getPreferences() ).previewToolbar ).toEqual( actions );
		expect( ( await readPreferences() ).previewToolbar ).toEqual( actions );
		expect( ( await patchPreferences( { previewToolbar: [] } ) ).status ).toBe( 204 );
		expect( ( await getPreferences() ).previewToolbar ).toEqual( [] );
	} );

	it( 'persists and clears the admin bar default shared with the desktop and PHP', async () => {
		expect( ( await getPreferences() ).hideFrontendAdminBar ).toBe( false );
		expect( ( await patchPreferences( { hideFrontendAdminBar: true } ) ).status ).toBe( 204 );
		expect( ( await getPreferences() ).hideFrontendAdminBar ).toBe( true );
		expect( JSON.parse( readFileSync( getMuPluginSettingsPath(), 'utf8' ) ) ).toEqual( {
			hideFrontendAdminBar: true,
			sites: {},
		} );
		expect( ( await patchPreferences( { hideFrontendAdminBar: null } ) ).status ).toBe( 204 );
		expect( ( await getPreferences() ).hideFrontendAdminBar ).toBe( false );
		expect( ( await patchPreferences( { hideFrontendAdminBar: 'hide' } ) ).status ).toBe( 400 );
	} );
	it( 'reports what the desktop stored', async () => {
		writePreferences( { preferredEditor: 'zed', preferredTerminal: 'iterm', colorScheme: 'dark' } );

		await expect( getPreferences() ).resolves.toMatchObject( {
			editor: 'zed',
			terminal: 'iterm',
			colorScheme: 'dark',
			analyticsEnabled: true,
		} );
	} );

	it( 'falls back to the desktop defaults when nothing is stored', async () => {
		await expect( getPreferences() ).resolves.toMatchObject( {
			editor: null,
			terminal: null,
			colorScheme: 'system',
			analyticsEnabled: true,
			defaultSiteDirectory: path.join( os.tmpdir(), 'studio-test-sites' ),
		} );
	} );

	it( 'persists a patch under the field names the desktop reads', async () => {
		const response = await patchPreferences( { colorScheme: 'dark', terminal: 'iterm' } );

		expect( response.status ).toBe( 204 );
		await expect( readPreferences() ).resolves.toMatchObject( {
			colorScheme: 'dark',
			preferredTerminal: 'iterm',
		} );
	} );

	it( 'treats null as a clear, leaving unrelated state alone', async () => {
		writeConfig( {
			install: { sentryUserId: 'abc' },
			preferences: { preferredEditor: 'zed', quitSitesBehavior: 'stop', colorScheme: 'dark' },
		} );

		const response = await patchPreferences( { editor: null, quitSitesBehavior: null } );

		expect( response.status ).toBe( 204 );
		const config = await readConfig();
		expect( config.preferences ).toEqual( { colorScheme: 'dark' } );
		expect( config.install ).toEqual( { sentryUserId: 'abc' } );
	} );

	it( 'stores locale and the analytics opt-out', async () => {
		const response = await patchPreferences( { locale: 'fr', analyticsEnabled: false } );

		expect( response.status ).toBe( 204 );
		await expect( getPreferences() ).resolves.toMatchObject( {
			locale: 'fr',
			analyticsEnabled: false,
		} );
	} );

	it.each( [
		[ 'a value outside the supported set', { colorScheme: 'chartreuse' } ],
		[ 'a locale with no translations', { locale: 'xx-fake' } ],
	] )( 'rejects %s instead of storing it', async ( _label, body ) => {
		const before = await readPreferences();
		const response = await patchPreferences( body );

		expect( response.status ).toBe( 400 );
		await expect( readPreferences() ).resolves.toEqual( before );
	} );
} );

describe( 'PATCH /api/sites/:id/frontend-admin-bar', () => {
	const patchAdminBar = ( siteId: string, hidden: unknown ) =>
		fetch( `${ server.url }/api/sites/${ siteId }/frontend-admin-bar`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { hidden } ),
		} );

	it( 'sets and clears only the site override, preserving the default and other metadata', async () => {
		writeConfig( {
			preferences: { hideFrontendAdminBar: true },
			sites: [ site( 'one', { sortOrder: 2, autoStart: true } ) ],
		} );
		expect( ( await patchAdminBar( 'one', false ) ).status ).toBe( 204 );
		expect( JSON.parse( readFileSync( getMuPluginSettingsPath(), 'utf8' ) ) ).toEqual( {
			hideFrontendAdminBar: true,
			sites: { one: false },
		} );
		expect( ( await patchAdminBar( 'one', null ) ).status ).toBe( 204 );
		const [ stored ] = ( await readConfig() ).sites;
		expect( stored ).toMatchObject( { sortOrder: 2, autoStart: true } );
		expect( stored ).not.toHaveProperty( 'hideFrontendAdminBar' );
	} );

	it( 'rejects malformed preferences and unknown sites', async () => {
		const before = await readConfig();
		expect( ( await patchAdminBar( 'one', 'hide' ) ).status ).toBe( 400 );
		expect( ( await patchAdminBar( 'one', undefined ) ).status ).toBe( 400 );
		expect( ( await patchAdminBar( 'missing', true ) ).status ).toBe( 404 );
		await expect( readConfig() ).resolves.toEqual( before );
	} );
} );

describe( 'POST /api/sites/sort-order', () => {
	it( 'stores the order without disturbing the desktop-only metadata', async () => {
		writeConfig( {
			sites: [ site( 'site-1', { sortOrder: 9000, autoStart: true } ), site( 'site-2' ) ],
		} );

		const response = await postSortOrder( {
			updates: [
				{ siteId: 'site-1', sortOrder: 1000 },
				{ siteId: 'site-2', sortOrder: 2000 },
			],
		} );

		expect( response.status ).toBe( 204 );
		expect( ( await readConfig() ).sites ).toMatchObject( [
			{ id: 'site-1', sortOrder: 1000, autoStart: true },
			{ id: 'site-2', sortOrder: 2000 },
		] );
	} );

	it( 'rejects a malformed payload', async () => {
		await expect( postSortOrder( { updates: 'nope' } ) ).resolves.toMatchObject( { status: 400 } );
	} );
} );

describe( '/api/onboarding-hints', () => {
	it( 'advertises support for first-run enrollment', async () => {
		const version = await ( await fetch( `${ server.url }/api/version` ) ).json();
		expect( version ).toMatchObject( { features: { walkthroughEnrollment: true } } );
	} );

	it( 'initializes fresh profiles and persists walkthrough progress alongside desktop hints', async () => {
		const initial = await ( await fetch( `${ server.url }/api/onboarding-hints` ) ).json();
		expect( initial ).toMatchObject( { walkthroughStep: 'create' } );
		const response = await fetch( `${ server.url }/api/onboarding-hints`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { walkthroughStep: 'try-chat', annotateHintDismissed: true } ),
		} );
		expect( response.status ).toBe( 204 );
		expect( await readPreferences() ).toMatchObject( {
			onboardingHints: { walkthroughStep: 'try-chat', annotateHintDismissed: true },
		} );
		const invalid = await fetch( `${ server.url }/api/onboarding-hints`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { walkthroughStep: 'invalid' } ),
		} );
		expect( invalid.status ).toBe( 400 );
		expect( await readPreferences() ).toMatchObject( {
			onboardingHints: { walkthroughStep: 'try-chat' },
		} );
	} );

	it( 'merges a patch into the progress the desktop stored', async () => {
		writePreferences( { onboardingHints: { tourCompletedVersion: 1, migratedFromClassic: true } } );

		const response = await fetch( `${ server.url }/api/onboarding-hints`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { tourCompletedVersion: 2 } ),
		} );

		expect( response.status ).toBe( 204 );
		const hints = await ( await fetch( `${ server.url }/api/onboarding-hints` ) ).json();
		expect( hints ).toEqual( { tourCompletedVersion: 2, migratedFromClassic: true } );
	} );
} );

describe( 'GET /api/site-defaults/path', () => {
	it( "proposes new sites under the desktop's default site directory", async () => {
		const siteDirectory = path.join( configDir, 'Sites' );
		writePreferences( { defaultSiteDirectory: siteDirectory } );

		const response = await fetch( `${ server.url }/api/site-defaults/path?name=My%20Site` );

		expect( ( await response.json() ).path ).toBe( path.join( siteDirectory, 'my-site' ) );
	} );
} );

describe( 'POST /api/site-defaults/folder', () => {
	const check = async ( folderPath: string ) =>
		fetch( `${ server.url }/api/site-defaults/folder`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { path: folderPath } ),
		} );

	it( 'says whether a typed folder in the site directory is empty or holds WordPress', async () => {
		writePreferences( { defaultSiteDirectory: configDir } );
		const wordPress = path.join( configDir, 'existing' );
		mkdirSync( path.join( wordPress, 'wp-content' ), { recursive: true } );
		mkdirSync( path.join( wordPress, 'wp-includes' ) );
		writeFileSync( path.join( wordPress, 'wp-load.php' ), '' );

		expect( await ( await check( path.join( configDir, 'new-site' ) ) ).json() ).toEqual( {
			path: path.join( configDir, 'new-site' ),
			name: 'new-site',
			isEmpty: true,
			isWordPress: false,
		} );
		expect( await ( await check( wordPress ) ).json() ).toMatchObject( {
			isEmpty: false,
			isWordPress: true,
		} );
		expect( ( await check( 'relative/site' ) ).status ).toBe( 400 );
		// Outside the home and site directories, the folder is left to `site create`.
		expect( await ( await check( path.parse( configDir ).root ) ).json() ).toMatchObject( {
			isEmpty: true,
			isWordPress: false,
		} );
	} );
} );

describe( 'GET/PATCH /api/onboarding', () => {
	it( 'shares the desktop completion flag and retains other settings', async () => {
		expect( await ( await fetch( `${ server.url }/api/onboarding` ) ).json() ).toBe( false );
		writePreferences( { colorScheme: 'dark', onboardingHints: { tourDismissedVersion: 2 } } );
		const response = await fetch( `${ server.url }/api/onboarding`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { completed: true } ),
		} );
		expect( response.status ).toBe( 204 );
		expect( await ( await fetch( `${ server.url }/api/onboarding` ) ).json() ).toBe( true );
		await expect( readPreferences() ).resolves.toMatchObject( {
			colorScheme: 'dark',
			onboardingHints: { tourDismissedVersion: 2 },
			onboardingCompleted: true,
		} );
	} );

	it.each( [ {}, { completed: 'true' }, { completed: null } ] )(
		'rejects invalid completion: %j',
		async ( body ) => {
			const response = await fetch( `${ server.url }/api/onboarding`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify( body ),
			} );
			expect( response.status ).toBe( 400 );
			expect( ( await readPreferences() ).onboardingCompleted ).toBeUndefined();
		}
	);
} );

describe( '/api/usage-notice', () => {
	const pending = async () => ( await fetch( `${ server.url }/api/usage-notice` ) ).json();

	it( 'is due once for someone onboarded before it, until it is seen', async () => {
		writePreferences( { onboardingCompleted: true } );
		expect( await pending() ).toBe( true );

		const response = await fetch( `${ server.url }/api/usage-notice/seen`, { method: 'PUT' } );

		expect( response.status ).toBe( 204 );
		expect( await pending() ).toBe( false );
		await expect( readPreferences() ).resolves.toMatchObject( { usageNoticeSeen: true } );
	} );

	it( 'is never due for someone who finishes onboarding now', async () => {
		expect( await pending() ).toBe( false );
		await fetch( `${ server.url }/api/onboarding`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify( { completed: true } ),
		} );
		expect( await pending() ).toBe( false );
		await expect( readPreferences() ).resolves.toMatchObject( { usageNoticeSeen: true } );
	} );
} );

it( 'shares the browser preference over HTTP and clears it back to the OS default', async () => {
	expect( ( await getPreferences() ).browser ).toBeNull();
	expect( ( await patchPreferences( { browser: 'chrome' } ) ).status ).toBe( 204 );
	expect( ( await getPreferences() ).browser ).toBe( 'chrome' );
	expect( ( await readPreferences() ).preferredBrowser ).toBe( 'chrome' );
	expect( ( await patchPreferences( { browser: 'unknown' } ) ).status ).toBe( 400 );
	expect( ( await patchPreferences( { browser: null } ) ).status ).toBe( 204 );
	expect( ( await getPreferences() ).browser ).toBeNull();
} );
