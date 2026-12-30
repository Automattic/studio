import fs from 'fs';
import os from 'os';
import path from 'path';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { identifyTracksEvent } from '@studio/common/lib/install';
import { type MockInstance, vi } from 'vitest';
import {
	formatUsageNoticeLines,
	maybeShowUsageNotice,
	setupUsageNotice,
} from 'cli/lib/usage-notice';

const noticeSeen = async () => ( await readConfig() ).preferences.usageNoticeSeen;

async function logIn() {
	await updateConfig( ( { providers } ) => {
		providers.configs.wpcom = {
			token: 'token',
			expiresAt: Date.now() + 60_000,
			user: { id: 123, email: 'user@example.com', displayName: 'User' },
		};
	} );
}

// process.stderr.isTTY is a plain own property, absent when stdio is piped as in the test runner.
const originalIsTTYDescriptor = Object.getOwnPropertyDescriptor( process.stderr, 'isTTY' );

function setStderrIsTTY( value: boolean | undefined ): void {
	Object.defineProperty( process.stderr, 'isTTY', { value, configurable: true, writable: true } );
}

const originalSend = process.send;
const originalArgv = process.argv;
let stderrWriteSpy: MockInstance;

beforeEach( () => {
	process.env.DEV_CONFIG_DIR = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-usage-notice-' ) );
	stderrWriteSpy = vi.spyOn( process.stderr, 'write' ).mockImplementation( () => true );
	process.argv = [ 'node', 'studio', 'list' ];
	// The vitest fork pool defines process.send, which would read as a Studio app running the CLI.
	process.send = undefined;
	setStderrIsTTY( true );
} );

afterEach( () => {
	fs.rmSync( process.env.DEV_CONFIG_DIR!, { recursive: true, force: true } );
	delete process.env.DEV_CONFIG_DIR;
	process.send = originalSend;
	process.argv = originalArgv;
	stderrWriteSpy.mockRestore();
	if ( originalIsTTYDescriptor ) {
		Object.defineProperty( process.stderr, 'isTTY', originalIsTTYDescriptor );
	} else {
		delete ( process.stderr as { isTTY?: boolean } ).isTTY;
	}
} );

it( 'says how to turn sharing off and where to learn more', () => {
	const notice = formatUsageNoticeLines().join( '\n' );

	expect( notice ).toContain( 'studio telemetry off' );
	expect( notice ).toContain( 'https://wordpress.studio/docs/telemetry/' );
} );

describe( 'setupUsageNotice', () => {
	it( 'shows the banner once to someone logged in, and links their events from then on', async () => {
		await logIn();
		expect( ( await identifyTracksEvent( {} ) ).identity.type ).toBe( 'anon' );

		await setupUsageNotice();

		expect( String( stderrWriteSpy.mock.calls[ 0 ][ 0 ] ) ).toContain( 'studio telemetry off' );
		expect( await noticeSeen() ).toBe( true );
		expect( ( await identifyTracksEvent( {} ) ).identity ).toEqual( {
			type: 'wpcom:user_id',
			id: '123',
		} );

		stderrWriteSpy.mockClear();
		await setupUsageNotice();
		expect( stderrWriteSpy ).not.toHaveBeenCalled();
	} );

	it( 'waits for a login', async () => {
		await setupUsageNotice();

		expect( stderrWriteSpy ).not.toHaveBeenCalled();
		expect( await noticeSeen() ).toBeUndefined();
	} );

	it( 'skips people who turned usage statistics off', async () => {
		await logIn();
		await updateConfig( ( { preferences } ) => {
			preferences.analyticsOptOut = true;
		} );

		await setupUsageNotice();

		expect( stderrWriteSpy ).not.toHaveBeenCalled();
		expect( await noticeSeen() ).toBeUndefined();
	} );

	it.each( [
		[ 'a Studio app runs the CLI', () => ( process.send = vi.fn() ) ],
		[ 'there is no terminal to read it in', () => setStderrIsTTY( undefined ) ],
		[ 'the Studio Code UI renders it', () => ( process.argv = [ 'node', 'studio', 'code' ] ) ],
	] )( 'leaves the notice unseen when %s', async ( _name, arrange ) => {
		await logIn();
		arrange();

		await setupUsageNotice();

		expect( stderrWriteSpy ).not.toHaveBeenCalled();
		expect( await noticeSeen() ).toBeUndefined();
	} );

	it( 'does not count the notice as seen when writing it fails', async () => {
		await logIn();
		stderrWriteSpy.mockImplementation( () => {
			throw Object.assign( new Error( 'broken pipe' ), { code: 'EPIPE' } );
		} );

		await expect( setupUsageNotice() ).resolves.toBeUndefined();

		expect( await noticeSeen() ).toBeUndefined();
	} );
} );

describe( 'maybeShowUsageNotice', () => {
	it( 'renders for someone about to log in, so the login is linked', async () => {
		const render = vi.fn();

		await maybeShowUsageNotice( render, { beforeLogin: true } );

		expect( render ).toHaveBeenCalledTimes( 1 );
		expect( await noticeSeen() ).toBe( true );
	} );

	it( 'renders through the caller in the Studio Code UI', async () => {
		await logIn();
		process.argv = [ 'node', 'studio', 'code' ];
		const render = vi.fn();

		await maybeShowUsageNotice( render );

		expect( render ).toHaveBeenCalledTimes( 1 );
		expect( await noticeSeen() ).toBe( true );
	} );
} );
