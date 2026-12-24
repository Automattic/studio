import { expect, it, vi } from 'vitest';
import { compose, encode } from '@studio/images';
import { sectionFoot } from './band';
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
	const picture = await encode(
		compose( { width: 48, height: 32, background: '#224466' } ),
		'image/png'
	);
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
	const shown = paint.mock.calls.map( ( [ request ] ) => request.references?.length );
	expect( shown[ 0 ] ).toBe( 1 );
	expect( shown.at( -1 ) ).toBe( 2 );
} );

it( 'finds a section’s foot above the magenta band', () => {
	const painting = compose( { width: 400, height: 300, background: '#f4efe6' }, [
		{ image: compose( { width: 200, height: 60, background: '#2f4a3a' } ), x: 100, y: 80 },
		{ image: compose( { width: 400, height: 100, background: '#ff00ff' } ), x: 0, y: 200 },
	] );
	const foot = sectionFoot( painting, 40 );
	expect( foot?.by ).toBe( 'band' );
	expect( foot?.rows ).toBeGreaterThan( 180 );
	expect( foot?.rows ).toBeLessThanOrEqual( 200 );
} );
