import {
	fauxAssistantMessage,
	fauxText,
	fauxThinking,
	fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux';
import { APP_CLIENT } from '@studio/agent/core/clients';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { JsonAdapter } from 'cli/ai/output-adapter';
import { PRIVACY_POLICY_URL, TOS_URL } from 'cli/lib/tos-notice';

function update( type: 'toolcall_delta' | 'thinking_delta' | 'text_delta' ) {
	const blocks = {
		text_delta: fauxText( 'part' ),
		thinking_delta: fauxThinking( 'part' ),
		toolcall_delta: fauxToolCall( 'Write', { content: 'part' } ),
	};
	const message = fauxAssistantMessage( blocks[ type ] );
	return {
		type: 'message_update' as const,
		message,
		assistantMessageEvent: { type, partial: message, contentIndex: 0, delta: 'part' },
	};
}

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

	it( 'streams text to the app and waits for complete tool arguments', () => {
		const adapter = new JsonAdapter( APP_CLIENT );
		const send = vi.spyOn( process, 'send' );
		const text = update( 'text_delta' );
		const end = {
			type: 'message_end' as const,
			message: fauxAssistantMessage( fauxToolCall( 'Write', { content: 'complete' } ) ),
		};
		adapter.handleEvent( update( 'thinking_delta' ) );
		adapter.handleEvent( text );
		adapter.handleEvent( update( 'toolcall_delta' ) );
		adapter.handleEvent( end );
		expect( send ).toHaveBeenCalledTimes( 2 );
		expect( send ).toHaveBeenNthCalledWith( 1, expect.objectContaining( { message: text } ) );
		expect( send ).toHaveBeenNthCalledWith( 2, expect.objectContaining( { message: end } ) );
		send.mockRestore();
	} );

	it( 'keeps partial tool arguments for other IPC callers', () => {
		const send = vi.spyOn( process, 'send' );
		const event = update( 'toolcall_delta' );
		new JsonAdapter().handleEvent( event );
		expect( send ).toHaveBeenCalledWith( expect.objectContaining( { message: event } ) );
		send.mockRestore();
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

	it( 'keeps partial updates on stdout even with the app client name', () => {
		const event = update( 'thinking_delta' );
		new JsonAdapter( APP_CLIENT ).handleEvent( event );
		expect( JSON.parse( String( stdout.mock.calls[ 0 ][ 0 ] ) ).message ).toEqual( event );
	} );

	it( 'declines what the agent asks, and still reports the question', async () => {
		const adapter = new JsonAdapter();

		expect( adapter.unattended ).toBe( true );
		const answers = await adapter.askUser( [
			{ question: 'Delete “Blog”', options: [], confirmation: { details: [ 'Blog' ] } },
			{ question: 'Which theme?', options: [] },
		] );

		expect( answers[ 'Delete “Blog”' ] ).toMatch( /^Denied: this run is unattended/ );
		expect( answers[ 'Which theme?' ] ).toMatch( /^No answer: this run is unattended/ );
		const events = stdout.mock.calls.map( ( [ line ] ) => JSON.parse( String( line ) ).type );
		expect( events ).toEqual( [ 'question.asked' ] );
	} );
} );
