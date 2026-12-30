import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readConfig } from '@studio/common/lib/config/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { mockReportSuccess } from 'cli/tests/test-utils';
import { runCommand } from '../telemetry';

vi.mock( 'cli/lib/tracks', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/tracks') >() ),
	recordTracksEvent: vi.fn( async () => undefined ),
} ) );
vi.mock( 'cli/logger', () => ( {
	Logger: class {
		reportSuccess = mockReportSuccess;
	},
} ) );

const preferences = async () => ( await readConfig() ).preferences;

beforeEach( () => {
	process.env.DEV_CONFIG_DIR = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-telemetry-' ) );
	vi.clearAllMocks();
} );

afterEach( () => {
	fs.rmSync( process.env.DEV_CONFIG_DIR!, { recursive: true, force: true } );
	delete process.env.DEV_CONFIG_DIR;
} );

it( 'reports sharing as on by default, without changing anything', async () => {
	await runCommand( 'status' );

	expect( mockReportSuccess ).toHaveBeenCalledWith( expect.stringContaining( 'sharing is on' ) );
	expect( mockReportSuccess ).toHaveBeenCalledWith(
		expect.stringContaining( 'linked to your account' )
	);
	expect( ( await preferences() ).analyticsOptOut ).toBeUndefined();
	expect( recordTracksEvent ).not.toHaveBeenCalled();
} );

it( 'turns sharing off, the setting the apps read too', async () => {
	await runCommand( 'off' );

	expect( ( await preferences() ).analyticsOptOut ).toBe( true );
	expect( mockReportSuccess ).toHaveBeenCalledWith( 'Usage data sharing is off.' );
	expect( recordTracksEvent ).toHaveBeenCalledWith( TRACKS_EVENTS.SETTING_TELEMETRY_CHANGE, {
		status: 'off',
		surface: 'settings',
	} );

	vi.mocked( mockReportSuccess ).mockClear();
	await runCommand( 'status' );
	expect( mockReportSuccess ).toHaveBeenCalledWith( 'Usage data sharing is off.' );
} );

it( 'turns sharing back on, which counts as seeing the usage notice', async () => {
	await runCommand( 'off' );
	await runCommand( 'on' );

	expect( await preferences() ).toMatchObject( { analyticsOptOut: false, usageNoticeSeen: true } );
	expect( mockReportSuccess ).toHaveBeenLastCalledWith(
		expect.stringContaining( 'linked to your account' )
	);
} );
