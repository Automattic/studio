import EventEmitter from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { CliCommandError } from '@studio/common/lib/cli-process';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { addDomainToCart, listSiteDomains, searchDomains } from './domains';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

// A CLI that reports `value` as its result, then succeeds.
function fakeCli( value: unknown ) {
	const execute = vi.fn( ( _args: string[] ) => {
		const emitter = new EventEmitter();
		setImmediate( () => {
			emitter.emit( 'data', { data: { action: 'result', value } } );
			emitter.emit( 'success' );
		} );
		return [ emitter, {} ];
	} );
	return execute as unknown as ExecuteCliCommand & typeof execute;
}

describe( 'searchDomains', () => {
	it( 'searches for the site and returns the suggestions', async () => {
		const suggestions = [ { domain: 'farm.com', kinds: [ 'register' ], price: '€13', free: true } ];
		const execute = fakeCli( suggestions );

		await expect( searchDomains( execute, ' farm ', 42 ) ).resolves.toEqual( suggestions );
		expect( execute.mock.calls[ 0 ][ 0 ] ).toEqual( [
			'domain',
			'search',
			'farm',
			'--remote-site',
			'42',
			'--format',
			'json',
		] );
	} );

	it( 'searches for no site when none is given, and never passes an option as the query', async () => {
		const execute = fakeCli( [] );

		await searchDomains( execute, '--remote-site' );

		expect( execute.mock.calls[ 0 ][ 0 ] ).toEqual( [
			'domain',
			'search',
			'remote-site',
			'--path',
			getConfigDirectory(),
			'--format',
			'json',
		] );
	} );
} );

it( "lists the site's domains", async () => {
	const execute = fakeCli( {
		site: { id: 42 },
		domains: [ { domain: 'farm.wordpress.com', kind: 'address', primary: true } ],
	} );

	await expect( listSiteDomains( execute, 42 ) ).resolves.toEqual( [
		{ domain: 'farm.wordpress.com', kind: 'address', primary: true },
	] );
} );

it( 'adds the domain to the cart as sold by the app, without opening checkout', async () => {
	const order = {
		domain: 'farm.com',
		kind: 'register',
		onItsOwn: false,
		free: true,
		checkoutUrl: 'https://wordpress.com/checkout/farm.wordpress.com',
	};
	const execute = fakeCli( { ...order, site: { id: 42 } } );

	await expect( addDomainToCart( execute, 'farm.com', 42 ) ).resolves.toEqual( order );
	expect( execute.mock.calls[ 0 ][ 0 ] ).toEqual( [
		'domain',
		'add',
		'farm.com',
		'--remote-site',
		'42',
		'--no-open',
		'--source',
		'studio-app',
		'--format',
		'json',
	] );
} );

it( 'rejects with the reason the command reported', async () => {
	const execute = vi.fn( () => {
		const emitter = new EventEmitter();
		setImmediate( () =>
			emitter.emit( 'failure', {
				error: new CliCommandError( {
					lastErrorMessage: 'Failed to search for domains: you are offline',
					cliCommandResult: { stdout: '', stderr: 'logs' },
					exitCode: 1,
					signal: null,
				} ),
			} )
		);
		return [ emitter, {} ];
	} ) as unknown as ExecuteCliCommand;

	await expect( searchDomains( execute, 'farm' ) ).rejects.toThrow(
		/^Failed to search for domains: you are offline$/
	);
} );
