// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';

const { main, setupErrorReporting } = vi.hoisted( () => ( {
	main: vi.fn(),
	setupErrorReporting: vi.fn(),
} ) );

vi.mock( '../index', () => ( { main } ) );
vi.mock( '../lib/error-reporting', () => ( {
	setupErrorReporting,
	reportCommandFailure: vi.fn(),
} ) );
vi.mock( '../lib/i18n', () => ( { loadTranslations: vi.fn() } ) );

afterEach( () => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
} );

it( 'tells the user to upgrade Node before loading the CLI or error reporting', async () => {
	vi.stubGlobal( '__MINIMUM_NODE_VERSION__', '22.0.0' );
	vi.spyOn( process, 'version', 'get' ).mockReturnValue( 'v18.20.4' );
	const exited = new Promise< void >( ( resolve ) => {
		vi.spyOn( process, 'exit' ).mockImplementation( () => {
			resolve();
			return undefined as never;
		} );
	} );
	const consoleError = vi.spyOn( console, 'error' ).mockImplementation( () => {} );

	await import( '../bootstrap' );
	await exited;

	expect( consoleError ).toHaveBeenCalledWith(
		expect.stringContaining(
			'Studio CLI requires Node.js 22.0.0 or newer. You are running v18.20.4.'
		)
	);
	expect( process.exit ).toHaveBeenCalledWith( 1 );
	expect( setupErrorReporting ).not.toHaveBeenCalled();
	expect( main ).not.toHaveBeenCalled();
} );
