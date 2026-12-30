import fs from 'fs';
import os from 'os';
import path from 'path';
import { readConfig } from '@studio/common/lib/config/store';
import { type MockInstance, vi } from 'vitest';
import {
	notifyTerminal,
	saveTerminalNotificationsSetting,
	terminalShowsNotifications,
} from 'cli/lib/notify';

const originalSend = process.send;
const isTTY = Object.getOwnPropertyDescriptor( process.stderr, 'isTTY' );
let write: MockInstance;

beforeEach( () => {
	vi.stubEnv( 'DEV_CONFIG_DIR', fs.mkdtempSync( path.join( os.tmpdir(), 'studio-notify-' ) ) );
	vi.stubEnv( 'TERM_PROGRAM', 'iTerm.app' );
	vi.stubEnv( 'TERM', 'xterm-256color' );
	process.send = undefined;
	Object.defineProperty( process.stderr, 'isTTY', { value: true, configurable: true } );
	write = vi.spyOn( process.stderr, 'write' ).mockImplementation( () => true );
} );

afterEach( () => {
	fs.rmSync( process.env.DEV_CONFIG_DIR!, { recursive: true, force: true } );
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	process.send = originalSend;
	if ( isTTY ) {
		Object.defineProperty( process.stderr, 'isTTY', isTTY );
	} else {
		delete ( process.stderr as { isTTY?: boolean } ).isTTY;
	}
} );

describe( 'terminalShowsNotifications', () => {
	it( 'knows terminals by TERM_PROGRAM, or by TERM where that is all they set', () => {
		expect( terminalShowsNotifications( { TERM_PROGRAM: 'WarpTerminal' } ) ).toBe( true );
		expect( terminalShowsNotifications( { TERM: 'xterm-kitty' } ) ).toBe( true );
		expect( terminalShowsNotifications( { TERM_PROGRAM: 'Apple_Terminal' } ) ).toBe( false );
		expect( terminalShowsNotifications( {} ) ).toBe( false );
	} );
} );

describe( 'notifyTerminal', () => {
	it( 'writes OSC 9 to stderr in a terminal that shows notifications, with no bare bell', async () => {
		await notifyTerminal( 'Studio Code finished\n' );
		expect( write ).toHaveBeenCalledExactlyOnceWith( '\x1b]9;Studio Code finished \x07' );
	} );

	it( 'stays quiet in other terminals unless turned on, and anywhere once turned off', async () => {
		vi.stubEnv( 'TERM_PROGRAM', 'Apple_Terminal' );
		await notifyTerminal( 'done' );
		expect( write ).not.toHaveBeenCalled();

		await saveTerminalNotificationsSetting( 'on' );
		await notifyTerminal( 'done' );
		expect( write ).toHaveBeenCalledTimes( 1 );

		vi.stubEnv( 'TERM_PROGRAM', 'iTerm.app' );
		await saveTerminalNotificationsSetting( 'off' );
		await notifyTerminal( 'done' );
		expect( write ).toHaveBeenCalledTimes( 1 );

		await saveTerminalNotificationsSetting( 'auto' );
		expect( ( await readConfig() ).cli ).not.toHaveProperty( 'terminalNotifications' );
	} );

	it( 'stays quiet when an app runs the CLI, or stderr is not a terminal', async () => {
		process.send = vi.fn();
		await notifyTerminal( 'done' );

		process.send = undefined;
		Object.defineProperty( process.stderr, 'isTTY', { value: false, configurable: true } );
		await notifyTerminal( 'done' );

		expect( write ).not.toHaveBeenCalled();
	} );
} );
