import { afterEach, expect, it, vi } from 'vitest';
import { connectLiveSite } from '../../sites/live-connection';
import type { ExecuteCliCommand } from '../cli-process';

const platform = process.platform;

afterEach( () => {
	Object.defineProperty( process, 'platform', { value: platform, configurable: true } );
} );

it( 'opens nothing on Windows, whose SSH can’t keep a connection for the next turn', async () => {
	Object.defineProperty( process, 'platform', { value: 'win32', configurable: true } );
	const execute = vi.fn() as unknown as ExecuteCliCommand;
	const onConnecting = vi.fn();
	expect( await connectLiveSite( execute, 'ssh:deploy@example.com:/var/www', onConnecting ) ).toBe(
		false
	);
	expect( execute ).not.toHaveBeenCalled();
	expect( onConnecting ).not.toHaveBeenCalled();
} );

it( 'runs `studio code connect` elsewhere', async () => {
	Object.defineProperty( process, 'platform', { value: 'darwin', configurable: true } );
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
