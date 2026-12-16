import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// On a Node.js release older than the minimum, the CLI's chunks can use syntax that release
// can't parse, so loading them fails before `main()` could check the version.
const { main } = vi.hoisted( () => ( { main: vi.fn() } ) );
vi.mock( 'cli/index', () => ( { main } ) );
vi.mock( 'cli/lib/error-reporting', () => ( {
	setupErrorReporting: vi.fn(),
	reportCommandFailure: vi.fn(),
} ) );

describe( 'bootstrap', () => {
	const realVersion = process.version;

	beforeEach( () => {
		vi.resetModules();
		main.mockClear();
		vi.stubGlobal( '__MINIMUM_NODE_VERSION__', '22.0.0' );
		vi.stubEnv( 'NODE_DISABLE_COMPILE_CACHE', '1' );
	} );

	afterEach( () => {
		Object.defineProperty( process, 'version', { value: realVersion } );
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	} );

	it( 'explains an unsupported Node.js version without loading the CLI', async () => {
		Object.defineProperty( process, 'version', { value: 'v18.19.1' } );
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( () => undefined as never );
		const error = vi.spyOn( console, 'error' ).mockImplementation( () => {} );

		await import( 'cli/bootstrap' );
		await vi.waitFor( () => expect( exit ).toHaveBeenCalledWith( 1 ) );

		expect( main ).not.toHaveBeenCalled();
		expect( error ).toHaveBeenCalledWith(
			expect.stringContaining( 'requires Node.js 22.0.0 or newer. You are running v18.19.1.' )
		);
	} );

	it( 'loads the CLI on a supported Node.js version', async () => {
		Object.defineProperty( process, 'version', { value: 'v22.1.0' } );
		const exit = vi.spyOn( process, 'exit' ).mockImplementation( () => undefined as never );

		await import( 'cli/bootstrap' );
		await vi.waitFor( () => expect( main ).toHaveBeenCalled() );

		expect( exit ).not.toHaveBeenCalled();
	} );
} );
