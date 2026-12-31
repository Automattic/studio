import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAgent } from '@studio/agent/node';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { updateConfig } from '@studio/common/lib/config/store';
import { afterEach, expect, it, vi } from 'vitest';
import { runStudioConversation } from 'cli/ai/eval-harnesses/studio';
import { runCommand as runCreatePreviewCommand } from 'cli/commands/preview/create';
import { disconnectFromDaemon, listProcesses } from 'cli/lib/daemon-client';
import { SITE_PROCESS_PREFIX } from 'cli/lib/types/process-manager-ipc';

// Replace the model-backed turns and the native daemon, not the harness or registry.
vi.mock( '@studio/agent/node', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/agent/node') >() ),
	createAgent: vi.fn(),
} ) );
vi.mock( 'cli/commands/preview/create', () => ( { runCommand: vi.fn() } ) );
vi.mock( 'cli/lib/daemon-client', () => ( {
	listProcesses: vi.fn(),
	disconnectFromDaemon: vi.fn(),
} ) );

let root: string | undefined;
afterEach( async () => {
	vi.unstubAllEnvs();
	if ( root ) {
		await rm( root, { recursive: true, force: true } );
	}
} );

it( 'refreshes the site selected during a turn before passing it to the follow-up', async () => {
	root = await mkdtemp( path.join( os.tmpdir(), 'studio-eval-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', root );
	vi.stubEnv( 'STUDIO_WPCOM_TOKEN', 'test-token' );
	vi.stubEnv( 'STUDIO_EVAL_SESSION_DIR', path.join( root, 'sessions' ) );
	const seeded = { id: 'seeded', name: 'Seeded', path: path.join( root, 'seeded' ) };
	const selected = { id: 'selected', name: 'Selected', path: path.join( root, 'selected' ) };
	const moved = { ...selected, name: 'Renamed', path: path.join( root, 'moved' ) };
	await updateConfig( ( config ) => {
		config.sites = [
			{ ...seeded, port: 8881, phpVersion: DEFAULT_PHP_VERSION, latestCliPid: 123 },
			{ ...moved, port: 8882, phpVersion: DEFAULT_PHP_VERSION, latestCliPid: 456 },
		];
	} );
	vi.mocked( listProcesses ).mockResolvedValue( [
		{ name: SITE_PROCESS_PREFIX + seeded.id, status: 'online', pid: 123, pmId: 1 },
		{ name: SITE_PROCESS_PREFIX + selected.id, status: 'stopped', pmId: 2 },
	] );

	const runTurn = vi.fn< ReturnType< typeof createAgent >[ 'runTurn' ] >();
	const actual =
		await vi.importActual< typeof import('@studio/agent/node') >( '@studio/agent/node' );
	vi.mocked( createAgent ).mockImplementation( ( { host } ) => {
		runTurn.mockImplementation( ( { prompt } ) => ( {
			result: ( async () => {
				if ( prompt === 'Select a site' ) {
					await host.selectSite?.( { ...selected, running: true } );
				}
			} )(),
			interrupt: async () => {},
			steer: async () => false,
			hasTool: () => false,
		} ) );
		return { ...actual.createAgent( { host } ), runTurn };
	} );

	const transcript = await runStudioConversation(
		{ prompt: 'Select a site', followUps: [ { prompt: 'Continue' } ] },
		{
			cwd: root,
			startedAt: Date.now(),
			activeSite: { name: seeded.name, path: seeded.path, running: false },
		}
	);

	expect( transcript.error ).toBeNull();
	expect( runTurn ).toHaveBeenNthCalledWith(
		1,
		expect.objectContaining( { activeSite: { ...seeded, running: true } } )
	);
	expect( runTurn ).toHaveBeenNthCalledWith(
		2,
		expect.objectContaining( { activeSite: { ...moved, running: false } } )
	);
	expect( disconnectFromDaemon ).toHaveBeenCalledTimes( 2 );
} );

it( 'records a made-up preview instead of creating a hosted one', async () => {
	root = await mkdtemp( path.join( os.tmpdir(), 'studio-eval-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', root );
	vi.stubEnv( 'STUDIO_EVAL_SESSION_DIR', path.join( root, 'sessions' ) );
	const site = {
		id: 'site',
		name: 'My Site',
		path: path.join( root, 'site' ),
		url: 'http://localhost:8881',
		phpVersion: DEFAULT_PHP_VERSION,
	};
	await updateConfig( ( config ) => {
		config.sites = [ { ...site, port: 8881 } ];
		config.providers.configs.wpcom = {
			token: 'test-token',
			user: { id: 1, email: 'eval@example.com', displayName: 'Eval' },
		};
	} );
	const actual =
		await vi.importActual< typeof import('@studio/agent/node') >( '@studio/agent/node' );
	let previews: unknown;
	vi.mocked( createAgent ).mockImplementation( ( { host } ) => ( {
		...actual.createAgent( { host } ),
		runTurn: () => ( {
			result: ( async () => {
				const preview = await host.previews.create( site, () => {} );
				previews = [ [ preview ], await host.previews.list( site ) ];
			} )(),
			interrupt: async () => {},
			steer: async () => false,
			hasTool: () => false,
		} ),
	} ) );

	const transcript = await runStudioConversation(
		{ prompt: 'Share my site' },
		{ cwd: root, startedAt: Date.now() }
	);

	expect( transcript.error ).toBeNull();
	expect( runCreatePreviewCommand ).not.toHaveBeenCalled();
	const saved = expect.objectContaining( { name: 'My Site Preview', localSiteId: 'site' } );
	expect( previews ).toEqual( [ [ saved ], [ saved ] ] );
} );
