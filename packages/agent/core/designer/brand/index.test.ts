import { parseDesignMd, themeJsonFromDesign } from '@studio/design-md';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compose, decode, encode } from '@studio/images';
import { paintBrand, openingLayout, paintOpening, settleBrand } from './index';
import { settleTokens } from './tokens';
import type { Capabilities, Painter } from '../types';

const face = { face: 'body', weight: 600 };
const ANSWER = {
	color: {
		palette: [
			{ slug: 'ground', name: 'Lime Paper', hex: '#F2F4F1', role: 'page ground', ground: 'page' },
			{ slug: 'spruce', name: 'Spruce', hex: '#1d2925', role: 'ink', ground: 'never' },
			{ slug: 'night', name: 'Night', hex: '#131b18', role: 'contrast ground', ground: 'section' },
			{ slug: 'clay', name: 'Clay', hex: '#8a3b1e', role: 'primary accent', ground: 'never' },
		],
		background: '#F2F4F1',
		foreground: '#1d2925',
		primary: '#8a3b1e',
		primaryForeground: '#ffffff',
	},
	typography: {
		fontFamilies: {
			display: { family: 'Schibsted Grotesk', weight: 500 },
			body: { family: 'Source Serif 4', weight: 400 },
		},
		fontSizes: { display: 72, h1: 60, h2: 48, h3: 30, body: 24, small: 18, nav: 18, button: 18 },
		lineHeight: { display: 1, heading: 1.1, body: 1.5 },
		letterSpacing: { display: 0, heading: 0, body: 0 },
		casing: { display: 'sentence', headings: 'sentence', nav: 'title', button: 'sentence' },
	},
	spacing: {
		canvasWidth: 1536,
		unit: 8,
		scale: [ 12, 24, 48 ],
		gutter: 96,
		sectionPadding: 120,
		componentGap: 24,
	},
	shape: { buttonRadius: 0, cardRadius: 12, borderWidth: 1 },
	chrome: {
		button: 'solid clay',
		link: 'underlined',
		rule: 'hairline',
		navigation: 'one line',
		spec: {
			button: {
				...face,
				style: 'solid',
				fill: '#8a3b1e',
				label: '#ffffff',
				border: null,
				borderWidth: 0,
				radius: 0,
				paddingY: 18,
				paddingX: 30,
				casing: 'sentence',
			},
			buttonOnContrast: { fill: null, label: '#F2F4F1', border: '#F2F4F1' },
			link: { ...face, color: null, underline: 1, offset: 4 },
			rule: { weight: 1, color: null, opacity: 0.2 },
			navigation: { ...face, size: 18, casing: 'title', gap: 30 },
		},
	},
	icons: {
		style: 'line',
		strokeWidth: 1.5,
		corners: 'round',
		sizes: { inline: 20, item: 36, feature: 56 },
		color: '#1d2925',
	},
	imagery: 'Window light on plaster.',
	motifs: 'A patch of daylight.',
	premise: 'A calm practice, lit by the day.',
};

const DEVICES = {
	devices: [ { name: 'Window patch', description: 'A lit shape.', use: 'Behind a headline.' } ],
};

const concept = {
	name: 'Afternoon',
	direction: 'Light on a wall.',
	fonts: null,
	opening: { headline: [ 'Hello' ], body: [], actions: [], supporting: [] },
};

function capabilities( answer: unknown, paint?: Painter ): Capabilities {
	return {
		text: async () => JSON.stringify( answer ),
		paint: paint ?? ( async () => plain( 48, 32, '#a9b3aa' ) ),
		render: async ( { views } ) => {
			const png = await plain( 30, 20, '#ececec' );
			return views.map( ( [ width, screen ] ) => ( {
				width,
				screen,
				png,
				height: screen,
				overflow: 0,
				measured: [],
			} ) );
		},
	};
}

const serve = ( families: Record< string, number[] > ) =>
	vi.stubGlobal( 'fetch', async ( url: string ) => {
		const [ , family, weight ] = /family=([^:]+):wght@(\d+)/.exec( url )!;
		return new Response( '', {
			status: families[ family.replace( /\+/g, ' ' ) ]?.includes( Number( weight ) ) ? 200 : 400,
		} );
	} );

const SERVED = { 'Schibsted Grotesk': [ 400, 500 ], 'Source Serif 4': [ 400, 600 ] };

const about = { concept, siteName: 'Halden & Co.', brief: 'A practice.' };
const plain = ( width: number, height: number, hex: string ) =>
	encode( compose( { width, height, background: hex } ), 'image/png' );

async function brand( paint?: Painter ) {
	serve( SERVED );
	return paintBrand( capabilities( ANSWER, paint ), about );
}

const settle = async ( opening?: Uint8Array ) => {
	const { tokens, fonts, devices } = await brand();
	return settleBrand( capabilities( DEVICES ), {
		tokens,
		fonts,
		devices,
		siteName: about.siteName,
		opening: opening ?? ( await plain( 1536, 1024, '#f2f4f1' ) ),
	} );
};

describe( 'a painted brand', () => {
	afterEach( () => vi.unstubAllGlobals() );

	it( 'sets type only in families and weights that can be loaded', async () => {
		serve( { 'Source Serif 4': [ 400, 700 ] } );
		const { tokens, fonts } = await settleTokens( capabilities( ANSWER ), concept, 'A practice.' );
		expect( tokens.typography.fontFamilies.display ).toEqual( {
			family: 'Source Serif 4',
			weight: 400,
		} );
		expect( fonts.display.family ).toBe( 'Source Serif 4' );
	} );

	it( 'asks again when the ink cannot be read on its ground', async () => {
		serve( SERVED );
		const pale = { ...ANSWER, color: { ...ANSWER.color, foreground: '#dddddd' } };
		const text = vi
			.fn()
			.mockResolvedValueOnce( JSON.stringify( pale ) )
			.mockResolvedValueOnce( JSON.stringify( ANSWER ) );
		await settleTokens( { ...capabilities( ANSWER ), text }, concept, 'A practice.' );
		expect( text.mock.calls[ 1 ][ 0 ].messages.at( -1 ).content ).toContain( 'contrast' );
	} );

	it( 'writes a DESIGN.md the theme is made from, in the pixels of a desktop page', async () => {
		const { siteDesignMd, designMd } = await settle();
		const design = parseDesignMd( siteDesignMd );
		const { themeJson } = themeJsonFromDesign( design, { version: 3 } )!;
		expect( design.colors ).toMatchObject( {
			background: '#f2f4f1',
			text: '#1d2925',
			primary: '#8a3b1e',
			night: '#131b18',
		} );
		expect( design.typography?.display.fontSize ).toMatch( /^clamp\(.*vw/ );
		expect( parseDesignMd( designMd ).typography?.body ).toMatchObject( { fontSize: '24px' } );
		expect( JSON.stringify( themeJson ) ).not.toMatch( /\{(colors|rounded|spacing|typography)\./ );
		expect( siteDesignMd ).toContain( 'Window patch' );
		expect( siteDesignMd ).not.toContain( concept.direction );
	} );

	it( 'follows the margin the opening was painted with', async () => {
		const word = compose( { width: 60, height: 20, background: '#1d2925' } );
		const hero = compose( { width: 1536, height: 1024, background: '#f2f4f1' }, [
			{ image: word, x: 160, y: 40 },
			{ image: word, x: 1536 - 160 - 60, y: 40 },
		] );
		const { tokens } = await settle( await encode( hero, 'image/png' ) );
		expect( tokens.spacing.gutter ).toBe( 160 );
	} );

	it( 'leaves out a card that cannot be painted', async () => {
		const paint: Painter = async ( { operation } ) => {
			if ( operation === 'board:devices' ) {
				throw new Error( 'refused' );
			}
			return plain( 48, 32, '#a9b3aa' );
		};
		const { unpainted, devices } = await brand( paint );
		expect( unpainted ).toEqual( [ 'devices: refused' ] );
		expect( devices ).toBeUndefined();
	} );

	it( 'paints an opening from its board and its logo, drawn on a ground of its own or on none', async () => {
		const logo = compose( { width: 48, height: 32 }, [
			{ image: compose( { width: 10, height: 6, background: '#8a3b1e' } ), x: 20, y: 12 },
		] );
		const painted = await brand( async ( { operation } ) =>
			operation === 'board:logo' ? encode( logo, 'image/png' ) : plain( 48, 32, '#a9b3aa' )
		);
		const paint = vi.fn< Painter >( async () => plain( 1536, 1024, '#f2f4f1' ) );
		const caps = capabilities( { composition: 'One wall.' }, paint );
		const opening = { ...about, navigation: [] };
		await paintOpening( caps, {
			...opening,
			brand: painted,
			layout: await openingLayout( caps, opening ),
		} );
		const { prompt, references } = paint.mock.calls[ 0 ][ 0 ];
		expect( prompt ).toContain( 'One wall.' );
		expect( prompt ).not.toContain( concept.direction );
		expect( prompt ).toContain( 'brand-mark, type-specimen.' );
		const mark = await decode( references!.at( -2 )!.bytes );
		expect( [ mark.width, mark.height ] ).toEqual( [ 26, 22 ] );
		expect( mark.data[ 3 ] ).toBe( 0 );
		expect( mark.data[ ( 11 * 26 + 13 ) * 4 + 3 ] ).toBe( 255 );
	} );
} );
