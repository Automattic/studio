import { expect, it } from 'vitest';
import { connect, serve, type Api } from './rpc';

type Sums = { add( a: number, b: number ): Promise< number >; fail(): Promise< void > };

it( 'calls the other end of a port, from a promise that resolves to the api', async () => {
	const { port1, port2 } = new MessageChannel();
	const errors: unknown[] = [];
	serve(
		{
			add: async ( a: number, b: number ) => a + b,
			fail: async () => {
				throw new Error( 'No' );
			},
		} as Api,
		port1,
		( error ) => errors.push( error )
	);

	const api = await Promise.resolve( connect< Sums >( port2, () => undefined ) );

	await expect( api.add( 2, 3 ) ).resolves.toBe( 5 );
	await expect( api.fail() ).rejects.toThrow( 'No' );
	expect( errors ).toEqual( [ new Error( 'No' ) ] );
	port1.close();
	port2.close();
} );
