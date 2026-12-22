import { planSectionsTool } from '@studio/agent/core/tools/plan-sections';

const plan = ( count: number, short?: boolean ) =>
	planSectionsTool.handler(
		{
			pages: [
				{ page: 'Home', sections: Array( count ).fill( { name: 'A', job: 'B', content: 'C' } ) },
			],
			short,
		} as never,
		{} as never
	);

it( 'sends a thin home page back, unless the user asked for one', async () => {
	await expect( plan( 3 ) ).rejects.toThrow( 'plan at least 4' );
	await expect( plan( 3, true ) ).resolves.toBeDefined();
	await expect( plan( 4 ) ).resolves.toBeDefined();
} );
