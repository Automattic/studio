import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const main = vi.fn();
const setupErrorReporting = vi.fn();
const reportCommandFailure = vi.fn();

vi.mock( 'cli/index', () => ( { main } ) );
vi.mock( 'cli/lib/error-reporting', () => ( { setupErrorReporting, reportCommandFailure } ) );

describe( 'bootstrap', () => {
	const version = Object.getOwnPropertyDescriptor( process, 'version' )!;
	const listeners = process.listeners( 'uncaughtException' );
	let exit: ReturnType< typeof vi.spyOn >;
	let error: ReturnType< typeof vi.spyOn >;

	beforeEach( () => {
		vi.resetModules();
		vi.stubGlobal( '__MINIMUM_NODE_VERSION__', '22.0.0' );
		vi.stubEnv( 'NODE_DISABLE_COMPILE_CACHE', '1' );
		exit = vi.spyOn( process, 'exit' ).mockImplementation( ( () => {} ) as never );
		error = vi.spyOn( console, 'error' ).mockImplementation( () => {} );
	} );

	afterEach( () => {
		Object.defineProperty( process, 'version', version );
		process
			.listeners( 'uncaughtException' )
			.filter( ( listener ) => ! listeners.includes( listener ) )
			.forEach( ( listener ) => process.off( 'uncaughtException', listener ) );
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		vi.clearAllMocks();
	} );

	it( 'asks for a newer Node.js without loading the CLI or reporting a crash', async () => {
		Object.defineProperty( process, 'version', { ...version, value: 'v18.20.4' } );

		await import( 'cli/bootstrap' );
		await vi.waitFor( () => expect( exit ).toHaveBeenCalledWith( 1 ) );

		expect( error ).toHaveBeenCalledWith(
			expect.stringContaining( 'Studio CLI requires Node.js 22.0.0 or newer' )
		);
		expect( main ).not.toHaveBeenCalled();
		expect( setupErrorReporting ).not.toHaveBeenCalled();
		expect( reportCommandFailure ).not.toHaveBeenCalled();
	} );

	it( 'runs the CLI on a supported Node.js', async () => {
		Object.defineProperty( process, 'version', { ...version, value: 'v22.0.0' } );

		await import( 'cli/bootstrap' );
		await vi.waitFor( () => expect( main ).toHaveBeenCalled() );

		expect( exit ).not.toHaveBeenCalled();
	} );
} );
