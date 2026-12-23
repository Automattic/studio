import { expect, it, vi } from 'vitest';
import * as pixels from '../pixels';
import { paintSection } from './index';
import type { BrandTokens } from '../tokens';
import type { Painter } from '../types';

const section = {
	role: 'closing',
	goal: '',
	ground: 'Pine',
	beat: '',
	carries: '',
	scene: '',
	photograph: null,
	copy: { headline: 'Come by', body: [], items: [], actions: [] },
} as never;

it( 'shows the opening only to a section with a photograph', async () => {
	const picture = await pixels.png( pixels.blank( 48, 32, '#224466' ) );
	const paint = vi.fn< Painter >( async () => picture );
	const caps = { paint, text: vi.fn(), render: vi.fn() };
	const identity = {
		tokens: {} as BrandTokens,
		designMd: '',
		brief: '',
		board: picture,
		hero: picture,
	};
	await paintSection( caps, identity, section );
	await paintSection( caps, identity, {
		...( section as object ),
		photograph: 'A door.',
	} as never );
	const shown = paint.mock.calls.map(
		( [ request ] ) => request.references?.map( ( { name } ) => name )
	);
	expect( shown[ 0 ] ).toEqual( [ 'board.jpg' ] );
	expect( shown.at( -1 ) ).toEqual( [ 'board.jpg', 'hero' ] );
} );
