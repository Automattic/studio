import { describe, expect, it, vi } from 'vitest';
import * as pixels from '../pixels';
import { writePage } from './index';
import { onPresets } from './presets';
import { fluidSizes, offScale, sizeProperties } from './scale';
import type { BrandTokens } from '../tokens';
import type { Capabilities, Painter } from '../types';

const tokens = {
	color: {
		palette: [],
		background: '#ffffff',
		foreground: '#111111',
		primary: '#224466',
		primaryForeground: '#ffffff',
	},
	chrome: {},
	spacing: { canvasWidth: 1536, sectionPadding: 96 },
	typography: {
		fontFamilies: {
			display: { family: 'Inter', weight: 700 },
			body: { family: 'Inter', weight: 400 },
		},
		fontSizes: {
			display: 96,
			h1: 64,
			h2: 48,
			h3: 32,
			h4: 24,
			body: 16,
			small: 12,
			nav: 16,
			button: 16,
		},
	},
} as unknown as BrandTokens;

const REPLY = [
	'```json\n{"crops":[{"file":"hero-photo.png","from":"plate","x":0,"y":0,"width":100,"height":100}]}\n```',
	'```html\n<section class="s-hero"><img src="assets/hero-photo.png" alt=""></section>\n```',
	'```css\n.s-hero{color:var(--color-foreground)}\n```',
].join( '\n' );

async function write( paint: Painter ) {
	const shot = await pixels.png( pixels.blank( 1280, 100, '#ffffff' ) );
	const caps: Capabilities = {
		text: vi.fn( async () => REPLY ),
		paint,
		render: async ( { views } ) =>
			views.map( ( [ width, screen ] ) => ( {
				width,
				screen,
				png: shot,
				height: 100,
				overflow: 0,
				measured: [],
			} ) ),
	};
	const page = await writePage( caps, {
		parts: [
			{
				id: 'hero',
				name: 'Opening',
				painting: await pixels.png( pixels.blank( 1536, 600, '#ffffff' ) ),
				words: '',
				opening: true,
				footer: false,
			},
		],
		designMd: '',
		tokens,
		rounds: 1,
	} );
	return pixels.edgeColour( await pixels.decode( page.assets[ 0 ].bytes ) );
}

describe( 'a section’s pictures', () => {
	it( 'are cut from the painting without its words', async () => {
		const plate = await pixels.png( pixels.blank( 1536, 1024, '#224466' ) );
		expect( await write( async () => plate ) ).toBe( '#224466' );
	} );

	it( 'are cut from the painting itself when it can’t be painted again', async () => {
		const failing = async () => {
			throw new Error( 'words only' );
		};
		expect( await write( failing ) ).toBe( '#ffffff' );
	} );
} );

it( 'carries on from the sections already written', async () => {
	const kept = {
		pageCss: '.container{}',
		parts: { hero: { html: '<p>Kept</p>', css: '', assets: [], collisions: [] } },
	};
	const text = vi.fn( async () => REPLY );
	const page = await writePage(
		{ text, paint: vi.fn< Painter >(), render: async () => [] },
		{
			parts: [
				{
					id: 'hero',
					name: 'Opening',
					painting: await pixels.png( pixels.blank( 1536, 600, '#ffffff' ) ),
					words: '',
					opening: true,
					footer: false,
				},
			],
			designMd: '',
			tokens,
			draft: kept,
		}
	);
	expect( page.parts ).toEqual( [ { id: 'hero', html: '<p>Kept</p>' } ] );
	expect( text ).not.toHaveBeenCalled();
} );

it( 'sets text at the brand’s sizes, none too small to read, and sees the ones that stray', () => {
	const css = sizeProperties( tokens );
	expect( css ).toMatch( /--text-display:clamp\(2\.\d+rem,.*?,5\.625rem\);--text-h1/u );
	expect( css ).toContain( '--text-body:1rem;' );
	expect( css ).toContain( '--text-small:0.875rem;' );
	expect(
		offScale(
			'.a{font-size:var(--text-h4)}.b svg{font-size:1em}.c{font-size:clamp(1rem,2vw,28px)}'
		)
	).toEqual( [ '.c: clamp(1rem,2vw,28px)' ] );
} );

it( 'reads what the page shares with its theme from the presets', () => {
	const css = onPresets(
		`:root{--color-ink-2:#111111;--color-foreground:#222222}${ sizeProperties(
			tokens
		) }.h2{font-family:"Open Sans",serif;color:var(--color-ink-2)}.x{font-family:Arial}`,
		{
			settings: {
				color: { palette: [ { slug: 'ink-2', color: '#111111' } ] },
				typography: {
					fontSizes: [
						{ slug: 'nav', size: '1rem' },
						{ slug: 'h2', size: fluidSizes( tokens ).text.h2 },
						{ slug: 'label', size: fluidSizes( tokens ).text.button },
					],
					fontFamilies: [ { slug: 'open-sans', fontFamily: '"Open Sans", sans-serif' } ],
				},
			},
		}
	);
	expect( css ).toContain( '--color-ink-2:var(--wp--preset--color--ink-2);' );
	expect( css ).toContain( '--color-foreground:#222222' );
	expect( css ).toContain( '--text-h2:var(--wp--preset--font-size--h-2)' );
	expect( css ).toContain( '--text-button:var(--wp--preset--font-size--label)' );
	expect( css ).toContain( '--text-body:1rem;' );
	expect( css ).toContain( '.h2{font-family:var(--wp--preset--font-family--open-sans);' );
	expect( css ).toContain( '.x{font-family:Arial}' );
} );
