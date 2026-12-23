// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { baseConfig } from '../vite.config.base';

vi.mock( 'cli/lib/update-notifier', () => ( { setupUpdateNotifier: vi.fn() } ) );

afterEach( () => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
} );

// undici, which `studio mcp`, `studio code` and downloads load, crashes without the zstd support
// Node.js got in 22.15.
it( 'asks for an upgrade on a Node.js version without zstd', async () => {
	vi.stubGlobal( '__STUDIO_CLI_VERSION__', '0.0.0' );
	vi.stubGlobal(
		'__MINIMUM_NODE_VERSION__',
		JSON.parse( baseConfig.define?.__MINIMUM_NODE_VERSION__ )
	);
	vi.spyOn( process, 'version', 'get' ).mockReturnValue( 'v22.14.0' );
	vi.spyOn( process, 'exit' ).mockImplementation( ( code ) => {
		throw new Error( `exit ${ code }` );
	} );
	const consoleError = vi.spyOn( console, 'error' ).mockImplementation( () => {} );

	const { main } = await import( '../index' );

	await expect( main() ).rejects.toThrow( 'exit 1' );
	expect( consoleError ).toHaveBeenCalledWith(
		expect.stringContaining( 'You are running v22.14.0.' )
	);
} );
