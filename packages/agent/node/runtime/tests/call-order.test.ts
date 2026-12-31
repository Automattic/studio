import { describe, expect, it } from 'vitest';
import { createCallOrder } from '@studio/agent/node/runtime/call-order';

const tick = ( ms: number ) => new Promise< void >( ( resolve ) => setTimeout( resolve, ms ) );

describe( 'the order of the tool calls of one message', () => {
	it( 'starts a call only when the file-writing calls before it have ended', async () => {
		const order = createCallOrder();
		const log: string[] = [];
		const call = ( toolName: string, name: string, ms = 0 ) =>
			order.run( toolName, async () => {
				log.push( `${ name } starts` );
				await tick( ms );
				log.push( `${ name } ends` );
			} );

		await Promise.all( [
			call( 'Bash', 'script', 20 ),
			call( 'wp_cli', 'publish' ),
			call( 'Write', 'file', 20 ),
			call( 'take_screenshot', 'capture' ),
		] );

		expect( log.indexOf( 'publish starts' ) ).toBeGreaterThan( log.indexOf( 'script ends' ) );
		expect( log.indexOf( 'capture starts' ) ).toBeGreaterThan( log.indexOf( 'file ends' ) );
	} );

	it( 'does not hold a call back for a writer that comes after it', async () => {
		const order = createCallOrder();
		const log: string[] = [];
		await Promise.all( [
			order.run( 'wp_cli', async () => void log.push( 'read' ) ),
			order.run( 'Bash', async () => {
				await tick( 20 );
				log.push( 'write' );
			} ),
		] );

		expect( log ).toEqual( [ 'read', 'write' ] );
	} );

	it( 'keeps two shell commands side by side', async () => {
		const order = createCallOrder();
		const log: string[] = [];
		await Promise.all( [
			order.run( 'Bash', async () => {
				await tick( 30 );
				log.push( 'slow' );
			} ),
			order.run( 'Bash', async () => void log.push( 'fast' ) ),
		] );

		expect( log ).toEqual( [ 'fast', 'slow' ] );
	} );

	it( 'goes on after a writer that failed, and passes that failure on', async () => {
		const order = createCallOrder();
		const [ failed, after ] = await Promise.allSettled( [
			order.run( 'Bash', async () => {
				await tick( 10 );
				throw new Error( 'exit 3' );
			} ),
			order.run( 'Read', async () => 'read' ),
		] );

		expect( failed ).toMatchObject( { status: 'rejected', reason: new Error( 'exit 3' ) } );
		expect( after ).toEqual( { status: 'fulfilled', value: 'read' } );
	} );

	it( 'does not hold a later message back for calls that have ended', async () => {
		const order = createCallOrder();
		await order.run( 'Bash', async () => tick( 5 ) );
		const startedAt = Date.now();
		await order.run( 'wp_cli', async () => undefined );

		expect( Date.now() - startedAt ).toBeLessThan( 50 );
	} );
} );
