import { describe, expect, it } from 'vitest';
import { createCallOrder } from '@studio/agent/node/runtime/call-order';

const tick = ( ms: number ) => new Promise< void >( ( resolve ) => setTimeout( resolve, ms ) );
const changes = ( toolName: string ) => ( { toolName, changesSite: true } );
const reads = ( toolName: string ) => ( { toolName, changesSite: false } );
const install = ( toolName: string ) => ( { toolName, changesSite: true, inOrder: true } );

describe( 'the order of the tool calls of one message', () => {
	const logged = () => {
		const order = createCallOrder();
		const log: string[] = [];
		const call = ( tool: Parameters< typeof order.run >[ 0 ], name: string, ms = 0 ) =>
			order.run( tool, async () => {
				log.push( `${ name } starts` );
				await tick( ms );
				log.push( `${ name } ends` );
			} );
		return { log, call };
	};

	it( 'starts a call only when the file-writing calls before it have ended', async () => {
		const { log, call } = logged();

		await Promise.all( [
			call( changes( 'Bash' ), 'script', 20 ),
			call( changes( 'wp_cli' ), 'publish' ),
			call( changes( 'Write' ), 'file', 20 ),
			call( reads( 'take_screenshot' ), 'capture' ),
		] );

		expect( log.indexOf( 'publish starts' ) ).toBeGreaterThan( log.indexOf( 'script ends' ) );
		expect( log.indexOf( 'capture starts' ) ).toBeGreaterThan( log.indexOf( 'file ends' ) );
	} );

	it( 'captures a page only after the WP-CLI change written before it', async () => {
		const { log, call } = logged();

		await Promise.all( [
			call( changes( 'wp_cli' ), 'update', 20 ),
			call( reads( 'take_screenshot' ), 'capture' ),
		] );

		expect( log ).toEqual( [ 'update starts', 'update ends', 'capture starts', 'capture ends' ] );
	} );

	it( 'runs a shell command only after the WP-CLI change written before it', async () => {
		const { log, call } = logged();

		// The update reads a scratch file that the shell command then deletes.
		await Promise.all( [
			call( changes( 'wp_cli' ), 'update', 20 ),
			call( changes( 'Bash' ), 'clean up' ),
		] );

		expect( log.indexOf( 'clean up starts' ) ).toBeGreaterThan( log.indexOf( 'update ends' ) );
	} );

	it( 'reads with WP-CLI only after the WP-CLI change written before it', async () => {
		const { log, call } = logged();

		await Promise.all( [
			call( changes( 'wp_cli' ), 'delete', 20 ),
			call( reads( 'wp_cli' ), 'list' ),
		] );

		expect( log ).toEqual( [ 'delete starts', 'delete ends', 'list starts', 'list ends' ] );
	} );

	it( 'does not hold a call back for a WP-CLI command that only reads', async () => {
		const { log, call } = logged();

		await Promise.all( [
			call( reads( 'wp_cli' ), 'list', 20 ),
			call( reads( 'take_screenshot' ), 'capture' ),
		] );

		expect( log.indexOf( 'capture ends' ) ).toBeLessThan( log.indexOf( 'list ends' ) );
	} );

	it( 'does not hold a call back for a writer that comes after it', async () => {
		const order = createCallOrder();
		const log: string[] = [];
		await Promise.all( [
			order.run( reads( 'wp_cli' ), async () => void log.push( 'read' ) ),
			order.run( changes( 'Bash' ), async () => {
				await tick( 20 );
				log.push( 'write' );
			} ),
		] );

		expect( log ).toEqual( [ 'read', 'write' ] );
	} );

	it.each( [ 'Bash', 'wp_cli' ] )( 'keeps two %s calls side by side', async ( toolName ) => {
		const order = createCallOrder();
		const log: string[] = [];
		await Promise.all( [
			order.run( changes( toolName ), async () => {
				await tick( 30 );
				log.push( 'slow' );
			} ),
			order.run( changes( toolName ), async () => void log.push( 'fast' ) ),
		] );

		expect( log ).toEqual( [ 'fast', 'slow' ] );
	} );

	it( 'runs a WP-CLI change only after the plugin install written before it', async () => {
		const { log, call } = logged();

		await Promise.all( [
			call( install( 'wp_cli' ), 'install', 20 ),
			call( changes( 'wp_cli' ), 'activate module' ),
		] );

		expect( log ).toEqual( [
			'install starts',
			'install ends',
			'activate module starts',
			'activate module ends',
		] );
	} );

	it( 'runs a plugin install only after the WP-CLI changes written before it', async () => {
		const { log, call } = logged();

		await Promise.all( [
			call( changes( 'wp_cli' ), 'option', 20 ),
			call( install( 'wp_cli' ), 'first install', 20 ),
			call( install( 'wp_cli' ), 'second install' ),
		] );

		expect( log ).toEqual( [
			'option starts',
			'option ends',
			'first install starts',
			'first install ends',
			'second install starts',
			'second install ends',
		] );
	} );

	it( 'goes on after a writer that failed, and passes that failure on', async () => {
		const order = createCallOrder();
		const [ failed, after ] = await Promise.allSettled( [
			order.run( changes( 'Bash' ), async () => {
				await tick( 10 );
				throw new Error( 'exit 3' );
			} ),
			order.run( reads( 'Read' ), async () => 'read' ),
		] );

		expect( failed ).toMatchObject( { status: 'rejected', reason: new Error( 'exit 3' ) } );
		expect( after ).toEqual( { status: 'fulfilled', value: 'read' } );
	} );

	it( 'does not hold a later message back for calls that have ended', async () => {
		const order = createCallOrder();
		await order.run( changes( 'Bash' ), async () => tick( 5 ) );
		const startedAt = Date.now();
		await order.run( reads( 'wp_cli' ), async () => undefined );

		expect( Date.now() - startedAt ).toBeLessThan( 50 );
	} );
} );
