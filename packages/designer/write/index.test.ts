import { expect, it } from 'vitest';
import * as pixels from '../pixels';
import { checkSection, cutPicture, inPalette } from './index';
import { onPresets } from './presets';
import { fluidSizes, offScale, sizeProperties } from './scale';
import type { BrandTokens } from '../tokens';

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

const render = async ( { views }: { views: ReadonlyArray< readonly [ number, number ] > } ) =>
	Promise.all(
		views.map( async ( [ width, screen ] ) => ( {
			width,
			screen,
			png: await pixels.png( pixels.blank( width, 100, '#ffffff' ) ),
			height: 100,
			overflow: 0,
			measured: width === 768 ? [ 'a runs into b' ] : [],
		} ) )
	);

it( 'cuts a picture at twice its size, inside the painting', async () => {
	const { bytes, edge } = await cutPicture(
		pixels.blank( 100, 50, '#224466' ),
		{ x: 80, y: -5, width: 40, height: 20 },
		true
	);
	expect( await pixels.decode( bytes ) ).toMatchObject( { width: 40, height: 40 } );
	expect( edge ).toBe( '#224466' );
} );

it( 'says what a section gets wrong, beside its painting', async () => {
	const { beside, findings } = await checkSection( render, {
		html: '<p>A</p>',
		css: '.a{color:#224467;font-size:22px}',
		tokens,
		painting: await pixels.png( pixels.blank( 1536, 600, '#224466' ) ),
	} );
	expect( await pixels.decode( beside ) ).toMatchObject( { width: 2024, height: 391 } );
	expect( findings.join( '\n' ) ).toMatch(
		/768px wide.*a runs into b[\s\S]*painted 500px tall[\s\S]*#224467 as --color-primary[\s\S]*\.a: 22px/
	);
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

it( "leaves the brand's own properties as they are when a stylesheet sets them again", () =>
	expect(
		inPalette( ':root{--color-primary:#224466;--gap:1rem}a{color:#224466}', tokens ).css
	).toBe( ':root{--gap:1rem}a{color:var(--color-primary)}' ) );
