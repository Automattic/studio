import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepStdoutForMcp } from 'cli/lib/mcp-stdout';

describe( 'keepStdoutForMcp', () => {
	const original = {
		log: console.log,
		info: console.info,
		debug: console.debug,
		error: console.error,
	};
	const isTTY = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
	const toStdout = vi.fn();
	const toStderr = vi.fn();

	beforeEach( () => {
		Object.assign( console, { log: toStdout, info: toStdout, debug: toStdout, error: toStderr } );
	} );

	afterEach( () => {
		Object.assign( console, original );
		process.stdin.isTTY = isTTY.stdin;
		process.stdout.isTTY = isTTY.stdout;
		vi.clearAllMocks();
	} );

	function setTTY( value: boolean ) {
		process.stdin.isTTY = value;
		process.stdout.isTTY = value;
	}

	function logEverything() {
		console.log( 'log' );
		console.info( 'info' );
		console.debug( 'debug' );
	}

	it( 'sends console output to stderr when `studio mcp` serves a client', () => {
		setTTY( false );
		keepStdoutForMcp( [ 'mcp' ] );
		logEverything();

		expect( toStdout ).not.toHaveBeenCalled();
		expect( toStderr ).toHaveBeenCalledTimes( 3 );
	} );

	it( 'keeps stdout when `studio mcp` runs in a terminal', () => {
		setTTY( true );
		keepStdoutForMcp( [ 'mcp' ] );
		logEverything();

		expect( toStdout ).toHaveBeenCalledTimes( 3 );
		expect( toStderr ).not.toHaveBeenCalled();
	} );

	it( 'keeps stdout for other commands', () => {
		setTTY( false );
		keepStdoutForMcp( [ 'site', 'list', '--format', 'json' ] );
		logEverything();

		expect( toStdout ).toHaveBeenCalledTimes( 3 );
		expect( toStderr ).not.toHaveBeenCalled();
	} );
} );
