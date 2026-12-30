import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CANCEL_SYNC_MESSAGE } from '@studio/common/lib/sync/cancel';

// Not automocked: that loads the real module graph, whose `when-exit` re-sends the emitted SIGTERM
// and, on Windows, kills the test worker.
vi.mock( 'cli/lib/daemon-client', () => ( { emitCliEvent: vi.fn() } ) );
vi.mock( 'cli/lib/native-php/php-process', () => ( { killAllLivePhpProcesses: vi.fn() } ) );

type SyncActivityModule = typeof import('../sync-activity');
let emitCliEvent: typeof import('cli/lib/daemon-client').emitCliEvent;
let killAllLivePhpProcesses: typeof import('cli/lib/native-php/php-process').killAllLivePhpProcesses;
let exitOnCancel: SyncActivityModule[ 'exitOnCancel' ];
let isCancellingSync: SyncActivityModule[ 'isCancellingSync' ];
let onCancel: SyncActivityModule[ 'onCancel' ];
let reportSyncActivity: SyncActivityModule[ 'reportSyncActivity' ];

// A cancel is once per process, so each test gets a module that hasn't been cancelled.
beforeEach( async () => {
	vi.resetModules();
	( { emitCliEvent } = await import( 'cli/lib/daemon-client' ) );
	( { killAllLivePhpProcesses } = await import( 'cli/lib/native-php/php-process' ) );
	( { exitOnCancel, isCancellingSync, onCancel, reportSyncActivity } = await import(
		'../sync-activity'
	) );
} );

describe( 'exitOnCancel', () => {
	const existingListeners = {
		SIGTERM: process.listeners( 'SIGTERM' ),
		message: process.listeners( 'message' ),
	};
	const addedListeners = ( event: 'SIGTERM' | 'message' ) => {
		const existing: unknown[] = existingListeners[ event ];
		return process.rawListeners( event ).filter( ( listener ) => ! existing.includes( listener ) );
	};

	afterEach( () => {
		for ( const event of [ 'SIGTERM', 'message' ] as const ) {
			for ( const listener of addedListeners( event ) ) {
				process.removeListener( event, listener as ( ...args: unknown[] ) => void );
			}
		}
		vi.restoreAllMocks();
	} );

	it.each( [
		[ 'uploading', true ],
		[ 'applyingChanges', false ],
	] as const )( 'on SIGTERM while %s, exits: %s', async ( phase, exits ) => {
		vi.mocked( emitCliEvent ).mockResolvedValue();
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( () => undefined as never );
		exitOnCancel();
		await reportSyncActivity( 'site-1', { kind: 'pending', direction: 'push', phase } );

		process.emit( 'SIGTERM' );

		await vi.waitFor( () => expect( exit ).toHaveBeenCalledTimes( exits ? 1 : 0 ) );
		if ( exits ) {
			expect( emitCliEvent ).toHaveBeenLastCalledWith( {
				event: 'sync-activity',
				data: { siteId: 'site-1', activity: { kind: 'cancelled', direction: 'push' } },
			} );
		}
	} );

	it( 'cancels a preview update while WordPress.com is rebuilding it', async () => {
		vi.mocked( emitCliEvent ).mockResolvedValue();
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( () => undefined as never );
		const abort = new AbortController();
		exitOnCancel( abort );
		await reportSyncActivity( 'site-1', {
			kind: 'pending',
			direction: 'preview',
			action: 'ready',
			hostname: 'preview.example.com',
		} );

		process.emit( 'SIGTERM' );

		await vi.waitFor( () => expect( exit ).toHaveBeenCalledTimes( 1 ) );
		expect( abort.signal.aborted ).toBe( true );
		expect( emitCliEvent ).toHaveBeenLastCalledWith( {
			event: 'sync-activity',
			data: { siteId: 'site-1', activity: { kind: 'cancelled', direction: 'preview' } },
		} );
	} );

	it( 'cancels on the host’s IPC message, which also works on Windows', async () => {
		vi.mocked( emitCliEvent ).mockResolvedValue();
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( () => undefined as never );
		exitOnCancel();
		await reportSyncActivity( 'site-1', {
			kind: 'pending',
			direction: 'pull',
			action: 'downloadFiles',
		} );

		// Only to the listener under test: Vitest's own would choke on the message.
		for ( const listener of addedListeners( 'message' ) ) {
			( listener as ( message: unknown ) => void )( CANCEL_SYNC_MESSAGE );
		}

		await vi.waitFor( () => expect( exit ).toHaveBeenCalledTimes( 1 ) );
		expect( emitCliEvent ).toHaveBeenLastCalledWith( {
			event: 'sync-activity',
			data: { siteId: 'site-1', activity: { kind: 'cancelled', direction: 'pull' } },
		} );
	} );

	// The listener holds the IPC channel open: left behind, the command couldn't exit.
	it( 'stops listening for the host’s message once the command is done', () => {
		const stopListening = exitOnCancel();
		expect( addedListeners( 'message' ) ).toHaveLength( 1 );

		stopListening();

		expect( addedListeners( 'message' ) ).toHaveLength( 0 );
	} );

	it( 'cleans up what a cancelled step would leave behind before exiting', async () => {
		vi.mocked( killAllLivePhpProcesses ).mockClear();
		vi.mocked( emitCliEvent ).mockResolvedValue();
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( () => undefined as never );
		const cleanup = vi.fn().mockResolvedValue( undefined );
		const finished = vi.fn().mockResolvedValue( undefined );
		exitOnCancel();
		onCancel( cleanup );
		onCancel( finished )();
		await reportSyncActivity( 'site-1', {
			kind: 'pending',
			direction: 'push',
			phase: 'creatingBackup',
			provider: 'spacefast',
		} );

		process.emit( 'SIGTERM' );

		await vi.waitFor( () => expect( exit ).toHaveBeenCalledTimes( 1 ) );
		expect( isCancellingSync() ).toBe( true );
		expect( cleanup ).toHaveBeenCalled();
		expect( finished ).not.toHaveBeenCalled();
		// PHP stops before the cleanups undo what it wrote, and again for any started since.
		const kills = vi.mocked( killAllLivePhpProcesses ).mock.invocationCallOrder;
		expect( kills ).toHaveLength( 2 );
		expect( kills[ 0 ] ).toBeLessThan( cleanup.mock.invocationCallOrder[ 0 ] );
		expect( kills[ 1 ] ).toBeLessThan( exit.mock.invocationCallOrder[ 0 ] );
		expect( kills[ 1 ] ).toBeGreaterThan( cleanup.mock.invocationCallOrder[ 0 ] );
		expect( emitCliEvent ).toHaveBeenLastCalledWith( {
			event: 'sync-activity',
			data: {
				siteId: 'site-1',
				activity: { kind: 'cancelled', direction: 'push', provider: 'spacefast' },
			},
		} );
	} );

	// The command keeps running until the process exits; its progress mustn't replace the cancel.
	it( 'reports nothing more once the sync is cancelling', async () => {
		vi.mocked( emitCliEvent ).mockResolvedValue();
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( () => undefined as never );
		exitOnCancel();
		await reportSyncActivity( 'site-1', {
			kind: 'pending',
			direction: 'pull',
			action: 'downloadFiles',
		} );
		process.emit( 'SIGTERM' );
		await vi.waitFor( () => expect( exit ).toHaveBeenCalledTimes( 1 ) );
		vi.mocked( emitCliEvent ).mockClear();

		await reportSyncActivity( 'site-1', {
			kind: 'pending',
			direction: 'pull',
			action: 'updateSite',
		} );
		await reportSyncActivity( 'site-1', { kind: 'error', direction: 'pull', message: 'killed' } );

		expect( emitCliEvent ).not.toHaveBeenCalled();
	} );
} );
