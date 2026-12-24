import { expect, it } from 'vitest';
import { decodePageJobData, encodePageJobData } from '@studio/agent/core/page-jobs';

it( 'carries a page job’s arguments and bytes as JSON', async () => {
	const allowUrl = () => true;
	const wire = JSON.parse(
		JSON.stringify(
			await encodePageJobData( [
				{ url: 'https://example.com/', signIn: async () => [ { name: 'a', value: 'b' } ] },
				{ width: 1280, height: 800 },
				{
					allowUrl: () => false,
					fullPage: true,
					image: new Uint8Array( [ 1, 2, 3 ] ),
					skip: undefined,
				},
			] )
		)
	);

	const [ target, viewport, options ] = decodePageJobData( wire, allowUrl ) as [
		{ url: string; signIn: () => Promise< unknown > },
		unknown,
		{ allowUrl: unknown; fullPage: boolean; image: Uint8Array },
	];
	expect( await target.signIn() ).toEqual( [ { name: 'a', value: 'b' } ] );
	expect( viewport ).toEqual( { width: 1280, height: 800 } );
	expect( options ).toEqual( { allowUrl, fullPage: true, image: new Uint8Array( [ 1, 2, 3 ] ) } );
} );
