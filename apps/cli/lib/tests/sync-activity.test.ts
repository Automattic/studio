import { afterEach, describe, expect, it, vi } from 'vitest';
import { CANCEL_SYNC_MESSAGE } from '@studio/common/lib/sync/cancel';
import { emitCliEvent } from 'cli/lib/daemon-client';
import { killAllLivePhpProcesses } from 'cli/lib/native-php/php-process';
import {
	listenForSyncCancel,
	isCancellingSync,
	onCancel,
	reportSyncActivity,
} from '../sync-activity';

// Not automocked: that loads the real module graph, whose `when-exit` re-sends the emitted SIGTERM
// and, on Windows, kills the test worker.
vi.mock( 'cli/lib/daemon-client', () => ( { emitCliEvent: vi.fn() } ) );
vi.mock( 'cli/lib/native-php/php-process', () => ( { killAllLivePhpProcesses: vi.fn() } ) );

describe( 'listenForSyncCancel', () => {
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
		listenForSyncCancel();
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

	it( 'cancels on the host’s IPC message, which also works on Windows', async () => {
		vi.mocked( emitCliEvent ).mockResolvedValue();
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( () => undefined as never );
		listenForSyncCancel();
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
		const stopListening = listenForSyncCancel();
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
		listenForSyncCancel();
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
} );
