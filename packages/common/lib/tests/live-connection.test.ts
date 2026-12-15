import { afterEach, expect, it, vi } from 'vitest';
import { connectLiveSite } from '../../sites/live-connection';
import type { ExecuteCliCommand } from '../cli-process';

const platform = process.platform;

afterEach( () => {
	Object.defineProperty( process, 'platform', { value: platform, configurable: true } );
} );

it.each( [ 'darwin', 'linux', 'win32' ] )( 'runs `studio code connect` on %s', async ( name ) => {
	Object.defineProperty( process, 'platform', { value: name, configurable: true } );
	const execute = vi.fn( () => {
		throw new Error( 'ran' );
	} ) as unknown as ExecuteCliCommand;
	await expect( connectLiveSite( execute, 'ssh:deploy@example.com:/var/www' ) ).rejects.toThrow(
		'ran'
	);
	expect( execute ).toHaveBeenCalledWith(
		[ 'code', 'connect', 'ssh:deploy@example.com:/var/www' ],
		expect.anything()
	);
} );
