import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupLogging } from 'src/logging';

vi.mock( 'file-stream-rotator', () => ( {
	getStream: () => ( { on: vi.fn(), write: vi.fn(), end: vi.fn() } ),
} ) );

describe( 'setupLogging', () => {
	const originalConsole = { log: console.log, warn: console.warn, error: console.error };
	const listenersBefore = {
		stdout: process.stdout.listeners( 'error' ),
		stderr: process.stderr.listeners( 'error' ),
		exit: process.listeners( 'exit' ),
		sigint: process.listeners( 'SIGINT' ),
	};

	beforeEach( () => {
		// Other code in the test runner may listen for stream errors; the app starts with none.
		process.stdout.removeAllListeners( 'error' );
		process.stderr.removeAllListeners( 'error' );
	} );

	afterEach( () => {
		Object.assign( console, originalConsole );
		for ( const [ stream, listeners ] of [
			[ process.stdout, listenersBefore.stdout ],
			[ process.stderr, listenersBefore.stderr ],
		] as const ) {
			stream.removeAllListeners( 'error' );
			listeners.forEach( ( listener ) => stream.on( 'error', listener as () => void ) );
		}
		process
			.listeners( 'exit' )
			.filter( ( listener ) => ! listenersBefore.exit.includes( listener ) )
			.forEach( ( listener ) => process.off( 'exit', listener ) );
		process
			.listeners( 'SIGINT' )
			.filter( ( listener ) => ! listenersBefore.sigint.includes( listener ) )
			.forEach( ( listener ) => process.off( 'SIGINT', listener ) );
	} );

	it.each( [ 'stdout', 'stderr' ] as const )(
		'keeps running when %s is closed by whatever launched the app',
		( name ) => {
			setupLogging( { isForkedProcess: true, logDir: '/mock/logs' } );

			const brokenPipe = Object.assign( new Error( 'write EPIPE' ), { code: 'EPIPE' } );

			expect( () => process[ name ].emit( 'error', brokenPipe ) ).not.toThrow();
		}
	);
} );
