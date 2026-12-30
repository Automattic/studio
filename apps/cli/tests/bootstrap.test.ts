// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reportCommandFailure } from '../lib/error-reporting';

vi.mock( '../index', () => ( { main: vi.fn() } ) );
vi.mock( '../lib/error-reporting', () => ( {
	setupErrorReporting: vi.fn(),
	reportCommandFailure: vi.fn(),
} ) );

const streams = [ process.stdout, process.stderr ];
let listeners: Array< ReturnType< typeof process.stdout.listeners > >;
let crashListeners: NodeJS.UncaughtExceptionListener[];

beforeEach( () => {
	vi.stubGlobal( '__MINIMUM_NODE_VERSION__', '22.0.0' );
	// Without the CLI's listener, nothing else may handle the error for it.
	listeners = streams.map( ( stream ) => stream.listeners( 'error' ) );
	streams.forEach( ( stream ) => stream.removeAllListeners( 'error' ) );
	crashListeners = process.listeners( 'uncaughtException' );
} );

afterEach( () => {
	vi.unstubAllGlobals();
	streams.forEach( ( stream, index ) => {
		stream.removeAllListeners( 'error' );
		listeners[ index ].forEach( ( listener ) =>
			stream.on( 'error', listener as ( error: Error ) => void )
		);
	} );
	process.removeAllListeners( 'uncaughtException' );
	crashListeners.forEach( ( listener ) => process.on( 'uncaughtException', listener ) );
} );

it( 'does not crash when the reader of its output has gone', async () => {
	await import( '../bootstrap' );

	const brokenPipe = Object.assign( new Error( 'write EPIPE' ), { code: 'EPIPE' } );
	for ( const stream of streams ) {
		expect( () => stream.emit( 'error', brokenPipe ) ).not.toThrow();
	}
	expect( reportCommandFailure ).not.toHaveBeenCalled();
} );
