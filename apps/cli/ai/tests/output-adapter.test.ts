import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { JsonAdapter } from 'cli/ai/output-adapter';
import { PRIVACY_POLICY_URL, TOS_URL } from 'cli/lib/tos-notice';

describe( 'JsonAdapter IPC messaging', () => {
	let originalSend: typeof process.send;
	let listeners: Array< ( message: unknown ) => void >;
	let originalOn: typeof process.on;
	let originalOff: typeof process.off;

	beforeEach( () => {
		listeners = [];
		originalSend = process.send;
		originalOn = process.on.bind( process );
		originalOff = process.off.bind( process );

		( process as unknown as { send: typeof process.send } ).send = ( () =>
			true ) as typeof process.send;

		process.on = ( ( event: string, listener: ( message: unknown ) => void ) => {
			if ( event === 'message' ) {
				listeners.push( listener );
				return process;
			}
			return originalOn( event as never, listener as never );
		} ) as typeof process.on;

		process.off = ( ( event: string, listener: ( message: unknown ) => void ) => {
			if ( event === 'message' ) {
				listeners = listeners.filter( ( l ) => l !== listener );
				return process;
			}
			return originalOff( event as never, listener as never );
		} ) as typeof process.off;
	} );

	afterEach( () => {
		( process as unknown as { send: typeof process.send } ).send = originalSend;
		process.on = originalOn;
		process.off = originalOff;
	} );

	it( 'calls onInterrupt when the parent sends an interrupt message', () => {
		const adapter = new JsonAdapter();
		const onInterrupt = vi.fn();
		adapter.onInterrupt = onInterrupt;

		adapter.start();

		expect( listeners ).toHaveLength( 1 );
		listeners[ 0 ]( { type: 'interrupt' } );

		expect( onInterrupt ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'ignores unrelated IPC messages', () => {
		const adapter = new JsonAdapter();
		const onInterrupt = vi.fn();
		adapter.onInterrupt = onInterrupt;

		adapter.start();

		listeners[ 0 ]( { type: 'answer', answers: { foo: 'bar' } } );
		listeners[ 0 ]( 'some-string' );
		listeners[ 0 ]( null );
		listeners[ 0 ]( { type: 'something-else' } );

		expect( onInterrupt ).not.toHaveBeenCalled();
	} );

	it( 'routes a correction to the active turn and reports a rejected delivery', async () => {
		const adapter = new JsonAdapter();
		adapter.onSteer = vi.fn().mockResolvedValue( false );
		const send = vi.spyOn( process, 'send' );
		adapter.start();
		const payload = { prompt: 'Make the heading shorter.' };
		listeners[ 0 ]( { type: 'steer', id: 'input-1', payload } );
		await vi.waitFor( () =>
			expect( send ).toHaveBeenCalledWith(
				expect.objectContaining( { type: 'steer.result', id: 'input-1', delivered: false } )
			)
		);
		expect( adapter.onSteer ).toHaveBeenCalledWith( 'input-1', payload );
		send.mockRestore();
	} );

	it( 'does nothing when onInterrupt is not set', () => {
		const adapter = new JsonAdapter();
		adapter.start();

		expect( () => listeners[ 0 ]( { type: 'interrupt' } ) ).not.toThrow();
	} );

	it( 'removes the IPC listener on stop', () => {
		const adapter = new JsonAdapter();
		adapter.onInterrupt = vi.fn();

		adapter.start();
		expect( listeners ).toHaveLength( 1 );

		adapter.stop();
		expect( listeners ).toHaveLength( 0 );
	} );

	it( 'does not install a listener when not running under a parent IPC channel', () => {
		( process as unknown as { send: typeof process.send } ).send =
			undefined as unknown as typeof process.send;

		const adapter = new JsonAdapter();
		adapter.onInterrupt = vi.fn();

		adapter.start();

		expect( listeners ).toHaveLength( 0 );
	} );
} );

describe( 'JsonAdapter notices', () => {
	let stderrWriteSpy: MockInstance;
	let stdoutWriteSpy: MockInstance;

	beforeEach( () => {
		stderrWriteSpy = vi.spyOn( process.stderr, 'write' ).mockImplementation( () => true );
		stdoutWriteSpy = vi.spyOn( process.stdout, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		stderrWriteSpy.mockRestore();
		stdoutWriteSpy.mockRestore();
	} );

	it( 'writes the notice with both URLs to stderr, keeping stdout clean', () => {
		new JsonAdapter().showTosNotice();

		expect( stderrWriteSpy ).toHaveBeenCalledTimes( 1 );
		const output = String( stderrWriteSpy.mock.calls[ 0 ][ 0 ] );
		expect( output ).toContain( TOS_URL );
		expect( output ).toContain( PRIVACY_POLICY_URL );
		expect( stdoutWriteSpy ).not.toHaveBeenCalled();
	} );

	it( 'writes the usage notice to stderr, keeping stdout clean', () => {
		new JsonAdapter().showUsageNotice();

		expect( stderrWriteSpy ).toHaveBeenCalledTimes( 1 );
		expect( String( stderrWriteSpy.mock.calls[ 0 ][ 0 ] ) ).toContain( 'studio telemetry off' );
		expect( stdoutWriteSpy ).not.toHaveBeenCalled();
	} );
} );

describe( 'JsonAdapter with no app attached', () => {
	let originalSend: typeof process.send;
	let stdout: MockInstance;

	beforeEach( () => {
		originalSend = process.send;
		( process as unknown as { send?: typeof process.send } ).send = undefined;
		stdout = vi.spyOn( process.stdout, 'write' ).mockImplementation( () => true );
	} );

	afterEach( () => {
		( process as unknown as { send?: typeof process.send } ).send = originalSend;
		stdout.mockRestore();
	} );

	it( 'declines a confirmation and lets the turn go on', async () => {
		const adapter = new JsonAdapter();

		expect( adapter.unattended ).toBe( true );
		const answers = await adapter.askUser( [
			{ question: 'Delete “Blog”', options: [], confirmation: { details: [ 'Blog' ] } },
		] );

		expect( answers[ 'Delete “Blog”' ] ).toMatch( /^Denied: this run is unattended/ );
		const events = stdout.mock.calls.map( ( [ line ] ) => JSON.parse( String( line ) ).type );
		expect( events ).toEqual( [ 'question.asked' ] );
	} );

	it( 'uses an answer that was passed in', async () => {
		const adapter = new JsonAdapter();
		adapter.permissionResponse = { 'Delete “Blog”': 'Approve' };

		expect( adapter.unattended ).toBe( false );
		expect( await adapter.askUser( [ { question: 'Delete “Blog”', options: [] } ] ) ).toEqual( {
			'Delete “Blog”': 'Approve',
		} );
	} );
} );
