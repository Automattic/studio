import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changeAutomations, moveHomeBot } from './index';

vi.unmock( 'proper-lockfile' );
vi.mock( 'cli/lib/daemon-client', () => ( {
	connectToDaemon: vi.fn(),
	stopProcess: vi.fn(),
	isProcessRunning: vi.fn(),
} ) );
// Setting the home up stops here.
vi.mock( '@studio/common/lib/download-file', () => ( {
	downloadFile: vi.fn().mockRejectedValue( new Error( 'Download failed' ) ),
} ) );

let directory: string;
beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-home-moves-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
} );
afterEach( async () => {
	vi.unstubAllEnvs();
	await fs.rm( directory, { recursive: true, force: true } );
} );

it( 'finishes an interrupted move on the site it started on, before its automations go on here', async () => {
	const home = getOrganizationDirectory();
	const record = path.join( home, 'moving-ledger' );
	await fs.mkdir( home, { recursive: true } );
	await fs.writeFile( record, 'wpcom:1' );
	const automation = {
		id: '4',
		name: 'Invoices',
		bot: 'ledger',
		chat: 'chat',
		message: 'Check the invoices.',
		source: null,
		reads: null,
		schedule: '0 9 * * 5',
		when: 'Fridays',
		paused: true,
		next: null,
		last: null,
	};
	await fs.writeFile( path.join( home, 'automations.json' ), JSON.stringify( [ automation ] ) );
	const refusal = 'This bot is already partly on wpcom:1. Move it there to finish.';
	await expect( moveHomeBot( 'ledger', 'wpcom:2' ) ).rejects.toThrow( refusal );
	await expect( changeAutomations( { pause: { id: '4', paused: false } } ) ).rejects.toThrow(
		refusal
	);
	expect( await fs.readFile( record, 'utf8' ) ).toBe( 'wpcom:1' );
} );
