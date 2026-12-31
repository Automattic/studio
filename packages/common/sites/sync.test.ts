import EventEmitter from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { killChild } from '@studio/common/lib/cli-process';
import {
	CANCEL_SYNC_MESSAGE,
	canCancelPreview,
	canCancelSyncActivity,
	canCancelPull,
	canCancelPush,
	isSyncCancelledError,
	PREVIEW_SYNC_ID,
} from '@studio/common/lib/sync/cancel';
import { createSyncRunner, pullSite, pushSite } from './sync';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

// How the child is killed is platform-specific and covered by
// `lib/tests/cli-process.test.ts`; here we only care that a cancel asks for it.
vi.mock( '@studio/common/lib/cli-process', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('@studio/common/lib/cli-process') >() ),
	killChild: vi.fn(),
} ) );

const LIVE_SITE = { provider: 'wpcom', id: 42 } as const;

function fakeCli() {
	const emitter = new EventEmitter();
	const child = { pid: 4242 };
	const execute = vi.fn( () => [ emitter, child ] ) as unknown as ExecuteCliCommand;
	return { emitter, child, execute };
}

describe( 'pullSite', () => {
	it( 'asks the CLI to stop and rejects as cancelled once it exits', async () => {
		const { emitter, child, execute } = fakeCli();
		const controller = new AbortController();
		const pulling = pullSite( execute, '/sites/local', LIVE_SITE, undefined, controller.signal );

		controller.abort();
		emitter.emit( 'failure', { error: new Error( 'exited' ) } );

		await expect( pulling ).rejects.toSatisfy( isSyncCancelledError );
		expect( killChild ).toHaveBeenCalledWith( child, { force: false } );
	} );

	it( 'asks over IPC when the channel is open, so the CLI can stop on any platform', async () => {
		const { emitter, child, execute } = fakeCli();
		Object.assign( child, { connected: true, send: vi.fn() } );
		vi.mocked( killChild ).mockClear();
		const controller = new AbortController();
		const pulling = pullSite( execute, '/sites/local', LIVE_SITE, undefined, controller.signal );

		controller.abort();
		emitter.emit( 'failure', { error: new Error( 'exited' ) } );

		await expect( pulling ).rejects.toSatisfy( isSyncCancelledError );
		expect( ( child as unknown as { send: unknown } ).send ).toHaveBeenCalledWith(
			CANCEL_SYNC_MESSAGE
		);
		expect( killChild ).not.toHaveBeenCalled();
	} );

	it( 'rejects immediately when the signal is already aborted', async () => {
		const { execute } = fakeCli();
		await expect(
			pullSite( execute, '/sites/local', LIVE_SITE, undefined, AbortSignal.abort() )
		).rejects.toSatisfy( isSyncCancelledError );
		expect( execute ).not.toHaveBeenCalled();
	} );

	// Each pull engine reads its own form of a file pick.
	it( 'passes both selection forms, one argv value per id or path', async () => {
		const { emitter, execute } = fakeCli();
		const includePathList = [ 'cjE6,ZjE6Lw==', 'cjI6,ZjI6Lw==', 'ZjM6Lw==' ];
		const pulling = pullSite( execute, '/sites/local', LIVE_SITE, {
			optionsToSync: [ 'paths' ],
			includePathList,
			onlyPaths: [ 'themes/one,two', 'uploads' ],
		} );

		emitter.emit( 'success' );
		await pulling;

		expect( execute ).toHaveBeenCalledWith(
			[
				'pull',
				'--path',
				'/sites/local',
				'--remote-site',
				'42',
				'--options',
				'paths',
				'--include-path-list',
				...includePathList,
				'--only',
				'themes/one,two',
				'--only',
				'uploads',
			],
			{ output: 'capture' }
		);
	} );
} );

describe( 'pushSite', () => {
	it( 'runs the CLI push with the selection and rejects with its error', async () => {
		const { emitter, execute } = fakeCli();
		const pushing = pushSite( execute, '/sites/local', LIVE_SITE, {
			optionsToSync: [ 'themes' ],
			specificSelectionPaths: [ 'wp-content/themes/twentytwentyfive' ],
		} );

		emitter.emit( 'failure', { error: new Error( 'Upload failed' ) } );

		await expect( pushing ).rejects.toThrow( 'Upload failed' );
		expect( execute ).toHaveBeenCalledWith(
			[
				'push',
				'--path',
				'/sites/local',
				'--remote-site',
				'42',
				'--options',
				'themes',
				'--include-only',
				'wp-content/themes/twentytwentyfive',
			],
			{ output: 'capture' }
		);
	} );

	it( 'passes the override for a live site that changed since the last sync', async () => {
		const { emitter, execute } = fakeCli();
		const pushing = pushSite( execute, '/sites/local', LIVE_SITE, {
			optionsToSync: [ 'all' ],
			overwriteLiveChanges: true,
		} );

		emitter.emit( 'success' );

		await pushing;
		expect( vi.mocked( execute ).mock.calls[ 0 ][ 0 ] ).toEqual( [
			'push',
			'--path',
			'/sites/local',
			'--remote-site',
			'42',
			'--options',
			'all',
			'--overwrite-live-changes',
		] );
	} );
} );

describe( 'cancellable phases', () => {
	it( 'allows stopping a push until the remote import is initiated', () => {
		expect( canCancelPush( 'creatingBackup' ) ).toBe( true );
		expect( canCancelPush( 'uploading' ) ).toBe( true );
		expect( canCancelPush( undefined ) ).toBe( true );

		// Everything from the import onwards is the live site being rebuilt.
		expect( canCancelPush( 'creatingRemoteBackup' ) ).toBe( false );
		expect( canCancelPush( 'applyingChanges' ) ).toBe( false );
		expect( canCancelPush( 'finishing' ) ).toBe( false );
	} );

	it( 'allows stopping a pull until the CLI starts writing the local site', () => {
		// Everything the CLI does before the first local write, in the order it
		// reports it — a pull is cancellable throughout.
		expect( canCancelPull( undefined ) ).toBe( true );
		expect( canCancelPull( 'startDaemon' ) ).toBe( true );
		expect( canCancelPull( 'loadSites' ) ).toBe( true );
		expect( canCancelPull( 'fetchRemoteSites' ) ).toBe( true );
		expect( canCancelPull( 'initiateBackup' ) ).toBe( true );
		expect( canCancelPull( 'download' ) ).toBe( true );
		// The Reprint pull's remote steps.
		expect( canCancelPull( 'loadWpComSites' ) ).toBe( true );
		expect( canCancelPull( 'preflight' ) ).toBe( true );
		expect( canCancelPull( 'downloadFiles' ) ).toBe( true );

		// `stopSite` is the first local write; the import actions after it come
		// from another logger enum, so anything unrecognised is refused too.
		expect( canCancelPull( 'stopSite' ) ).toBe( false );
		expect( canCancelPull( 'extractBackup' ) ).toBe( false );
		expect( canCancelPull( 'importDatabase' ) ).toBe( false );
		expect( canCancelPull( 'createSite' ) ).toBe( false );
		// A Reprint re-pull's download, and every Reprint step after a download.
		expect( canCancelPull( 'updateSite' ) ).toBe( false );
		expect( canCancelPull( 'startSite' ) ).toBe( false );
	} );

	it( 'allows stopping a preview until Studio starts saving it', () => {
		expect( canCancelPreview( undefined ) ).toBe( true );
		expect( canCancelPreview( 'validate' ) ).toBe( true );
		expect( canCancelPreview( 'archive' ) ).toBe( true );
		expect( canCancelPreview( 'upload' ) ).toBe( true );
		expect( canCancelPreview( 'ready' ) ).toBe( true );
		expect(
			canCancelSyncActivity( { kind: 'pending', direction: 'preview', action: 'ready' } )
		).toBe( false );
		expect(
			canCancelSyncActivity( {
				kind: 'pending',
				direction: 'preview',
				action: 'creating',
				hostname: 'old.wp.build',
			} )
		).toBe( false );
		expect( canCancelPreview( 'appdata' ) ).toBe( false );
	} );

	it( 'recognises a cancelled sync through IPC and HTTP error wrapping', () => {
		expect( isSyncCancelledError( new Error( 'STUDIO_SYNC_CANCELLED' ) ) ).toBe( true );
		expect(
			isSyncCancelledError(
				new Error( "Error invoking remote method 'pushSite': Error: STUDIO_SYNC_CANCELLED" )
			)
		).toBe( true );
		expect( isSyncCancelledError( new Error( 'Remote backup failed' ) ) ).toBe( false );
	} );
} );

describe( 'remote site argument', () => {
	// WordPress.com sites go by their id; other providers name themselves.
	it( 'names a site on another provider by provider and id', async () => {
		const { emitter, execute } = fakeCli();
		const pushing = pushSite( execute, '/sites/local', { provider: 'spacefast', id: 'spc_1' } );

		emitter.emit( 'success' );
		await pushing;

		expect( execute ).toHaveBeenCalledWith(
			expect.arrayContaining( [ '--remote-site', 'spacefast:spc_1' ] ),
			expect.anything()
		);
	} );
} );

describe( 'createSyncRunner', () => {
	it( 'cancels only the sync running for that site and remote site', async () => {
		const first = fakeCli();
		const pushing = createSyncRunner( first.execute ).push( 'site-1', '/sites/local', LIVE_SITE );
		const second = fakeCli();
		const runner = createSyncRunner( second.execute );
		const pulling = runner.pull( 'site-1', '/sites/local', LIVE_SITE );

		runner.cancel( 'site-1', 7 );
		first.emitter.emit( 'success' );
		runner.cancel( 'site-1', 42 );
		second.emitter.emit( 'failure', { error: new Error( 'exited' ) } );

		await expect( pushing ).resolves.toEqual( { cancelled: false } );
		await expect( pulling ).resolves.toEqual( { cancelled: true } );
	} );

	it( 'returns the preview link as soon as the CLI reports completion', async () => {
		const { emitter, execute } = fakeCli();
		const updating = createSyncRunner( execute ).preview(
			'site-1',
			'/sites/local',
			'preview.example.com'
		);
		emitter.emit( 'data', { data: { action: 'result', value: { url: 'preview.example.com' } } } );
		emitter.emit( 'data', { data: { action: 'done' } } );
		await expect( updating ).resolves.toEqual( { cancelled: false, url: 'preview.example.com' } );
	} );
	it( 'cancels an in-progress preview update', async () => {
		const { emitter, child, execute } = fakeCli();
		Object.assign( child, { connected: true, send: vi.fn() } );
		const runner = createSyncRunner( execute );
		const updating = runner.preview( 'site-1', '/sites/local', 'preview.example.com' );

		runner.cancel( 'site-1', PREVIEW_SYNC_ID );
		emitter.emit( 'data', { data: { action: 'done' } } );
		emitter.emit( 'failure', { error: new Error( 'exited' ) } );

		await expect( updating ).resolves.toEqual( { cancelled: true } );
		expect( ( child as unknown as { send: unknown } ).send ).toHaveBeenCalledWith(
			CANCEL_SYNC_MESSAGE
		);
	} );
} );
