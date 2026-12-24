import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as designer from '@studio/designer';
import { getToolDisplayName } from '@studio/agent/protocol/tools';
import { designerCapabilities } from '@studio/agent/core/designer';
import { pageJobs } from '@studio/agent/core/page-jobs';
import {
	paintHeroesTool,
	paintSectionsTool,
	repaintSectionsTool,
	settleBrandTool,
	WORK_OF_ART_TOOLS,
	writePaintedPageTool,
} from '@studio/agent/core/tools/work-of-art';
import '@studio/agent/node/platform';
import { resolveConversationTools, resolveExternalTools } from '@studio/agent/node/tools';
import { createFakeHost, fakeSite } from './fake-host';
import type { Completer, ImageGenerator } from '@studio/agent/node';

vi.mock( '@studio/designer', async ( original ) => ( {
	...( await original< typeof designer >() ),
	writeConcepts: vi.fn(),
	paintBrand: vi.fn(),
	paintOpening: vi.fn(),
	drawOption: vi.fn(),
	settleBrand: vi.fn(),
	directSection: vi.fn(),
	paintSection: vi.fn(),
	writePage: vi.fn(),
} ) );

const DESIGN = `---
name: Lumen
colors:
  background: "#ffffff"
  text: "#111111"
  primary: "#224466"
typography:
  body:
    fontFamily: Georgia
---

## Overview

Calm.
`;

const concept = ( name: string ) => ( {
	name,
	direction: `${ name } light.`,
	fonts: null,
	opening: { headline: [ 'Breathe' ], body: [], actions: [ 'Book' ], supporting: [] },
} );
const words = { headline: 'Breathe', body: [], items: [], actions: [] };
const section = ( id: string, footer?: boolean ) => ( {
	id,
	name: id,
	ask: id,
	...words,
	postType: '',
	postCount: 0,
	...( footer && { footer } ),
} );
const heroes = {
	nameOrPath: 'My Site',
	siteName: 'Lumen Yoga',
	brief: 'A yoga studio.',
	pagePurpose: 'Book a class.',
	navigation: [ 'Classes' ],
	headline: 'Breathe',
	body: [],
	actions: [ 'Book' ],
	facts: [],
};

describe( 'the painting tools', () => {
	let painting: Uint8Array;
	let folder: string;
	let host: ReturnType< typeof createFakeHost >;
	const run = async (
		tool: { handler: ( args: never, context: never ) => Promise< { content: unknown[] } > },
		args: unknown
	) =>
		(
			( await tool.handler( args as never, { host, onProgress: () => {} } as never ) )
				.content[ 0 ] as { text: string }
		 ).text;

	beforeEach( async () => {
		folder = await mkdtemp( path.join( tmpdir(), 'work-of-art-' ) );
		host = createFakeHost();
		host.sites.resolve = async () => ( { ...fakeSite, path: folder } );
		host.completer = async () => vi.fn< Completer >();
		host.imageGenerator = async () => vi.fn< ImageGenerator >();
		painting = await designer.pixels.png( designer.pixels.blank( 8, 8, '#224466' ) );
		const look = ( name: string ) => ( {
			tokens: { name, color: { palette: [], background: '#ffffff', foreground: '#111111' } },
			fonts: {},
		} );
		vi.mocked( designer.writeConcepts ).mockImplementation( async ( _caps, { count } ) =>
			[ 'Morning', 'Noon', 'Evening', 'Night' ].slice( 0, count ).map( concept )
		);
		vi.mocked( designer.paintBrand ).mockImplementation(
			async ( _caps, { concept: { name } } ) =>
				( { ...look( name ), board: painting, devices: painting, unpainted: [] } ) as never
		);
		vi.mocked( designer.drawOption ).mockResolvedValue( painting );
		vi.mocked( designer.paintOpening ).mockResolvedValue( painting );
		vi.mocked( designer.settleBrand ).mockImplementation(
			async ( _caps, { tokens, fonts } ) =>
				( { tokens, fonts, designMd: DESIGN, siteDesignMd: DESIGN } ) as never
		);
		vi.mocked( designer.directSection ).mockImplementation(
			async ( _caps, _identity, request ) =>
				( { beat: 'Still', scene: 'A scene', copy: request.words } ) as never
		);
		vi.mocked( designer.paintSection ).mockResolvedValue( {
			painting,
			cut: 'band',
			paintings: 1,
		} );
		vi.mocked( designer.writePage ).mockResolvedValue( {
			parts: [
				{ id: 'hero', html: '<section class="s-hero"><h1>Breathe</h1></section>' },
				{ id: 'footer', html: '<footer class="s-footer"><p>Portland</p></footer>' },
			],
			css: '.s-hero{color:#111111}',
			assets: [],
			left: [],
		} );
		vi.spyOn( pageJobs, 'serializeBlocks' ).mockImplementation( async ( blocks ) =>
			JSON.stringify( blocks )
		);
		vi.spyOn( pageJobs, 'validateBlocks' ).mockResolvedValue( {
			totalBlocks: 2,
			validBlocks: 2,
			invalidBlocks: 0,
			results: [],
		} );
	} );

	afterEach( async () => {
		vi.restoreAllMocks();
		vi.clearAllMocks();
		await rm( folder, { recursive: true, force: true } );
	} );

	const paintSite = async ( hero: number ) => {
		await run( paintHeroesTool, heroes );
		await run( settleBrandTool, { nameOrPath: 'My Site', hero } );
		await run( paintSectionsTool, {
			nameOrPath: 'My Site',
			sections: [ section( 'footer', true ) ],
		} );
	};

	it( 'keeps the openings it could paint when one fails', async () => {
		vi.mocked( designer.paintOpening ).mockRejectedValueOnce( new Error( 'the painter is busy' ) );
		const text = await run( paintHeroesTool, heroes );
		expect( text.match( /^Opening \d/gm ) ).toHaveLength( 3 );
		expect( text ).toContain( 'the painter is busy' );
	} );

	it( 'shows the earlier ideas to whoever writes the next ones', async () => {
		await run( paintHeroesTool, heroes );
		await run( paintHeroesTool, { ...heroes, feedback: 'Warmer', basedOn: 2 } );
		const request = vi.mocked( designer.writeConcepts ).mock.calls[ 1 ][ 1 ];
		expect( request.earlier ).toHaveLength( 4 );
		expect( request.basedOn?.name ).toBe( 'Noon' );
	} );

	it( 'paints each opening from the board of its own brand', async () => {
		await run( paintHeroesTool, heroes );
		const calls = vi.mocked( designer.paintOpening ).mock.calls.map( ( [ , request ] ) => request );
		expect( calls ).toHaveLength( 4 );
		for ( const { concept: idea, brand } of calls ) {
			expect( brand.tokens ).toMatchObject( { name: idea.name } );
		}
	} );

	it( 'makes the brand of the picked opening the brand of the site', async () => {
		await run( paintHeroesTool, heroes );
		await run( settleBrandTool, { nameOrPath: 'My Site', hero: 3 } );
		expect( vi.mocked( designer.settleBrand ).mock.calls[ 0 ][ 1 ].tokens ).toMatchObject( {
			name: 'Evening',
		} );
		expect( await readFile( path.join( folder, 'DESIGN.md' ), 'utf8' ) ).toBe( DESIGN );
	} );

	it( 'leaves the DESIGN.md of a look that stays as it is', async () => {
		const own = '# The look of the site';
		await writeFile( path.join( folder, 'DESIGN.md' ), own );
		await run( paintHeroesTool, { ...heroes, keepLook: true } );
		await run( settleBrandTool, { nameOrPath: 'My Site', hero: 1 } );
		expect( designer.paintBrand ).toHaveBeenCalledOnce();
		expect( vi.mocked( designer.paintBrand ).mock.calls[ 0 ][ 1 ].designMd ).toBe( own );
		expect( await readFile( path.join( folder, 'DESIGN.md' ), 'utf8' ) ).toBe( own );
	} );

	it( 'designs each section knowing the ones above it', async () => {
		await run( paintHeroesTool, heroes );
		await run( settleBrandTool, { nameOrPath: 'My Site', hero: 1 } );
		await run( paintSectionsTool, {
			nameOrPath: 'My Site',
			sections: [ 'classes', 'teachers', 'prices', 'visit' ]
				.map( ( id ) => section( id ) )
				.concat( section( 'footer', true ) ),
		} );
		const above = vi.mocked( designer.directSection ).mock.calls.map( ( call ) => call[ 2 ].above );
		expect( above.map( ( sections ) => sections.length ) ).toEqual( [ 0, 1, 2, 3, 4 ] );
	} );

	it( 'paints one section again as it was designed', async () => {
		await paintSite( 1 );
		vi.mocked( designer.paintSection ).mockClear();
		await run( repaintSectionsTool, { nameOrPath: 'My Site', ids: [ 'footer' ] } );
		expect( designer.paintSection ).toHaveBeenCalledOnce();
		expect( designer.directSection ).toHaveBeenCalledOnce();
	} );

	it( 'publishes the page, with the footer as a part the other pages share', async () => {
		await paintSite( 2 );
		const page = await vi.mocked( designer.writePage )( {} as never, {} as never );
		vi.mocked( designer.writePage ).mockResolvedValue( {
			...page,
			parts: [
				{ id: 'hero', html: '<figure><img src="assets/hero-a.jpg" alt=""></figure>' },
				{ id: 'footer', html: '<footer><p>Portland</p><img src="assets/foot.jpg"></footer>' },
			],
			css: ':root{--color-primary:#224466}',
			assets: [ 'hero-a.jpg', 'foot.jpg' ].map( ( name ) => ( {
				name,
				bytes: painting,
				mediaType: 'image/jpeg',
			} ) ),
		} );
		vi.mocked( host.sites.wpCli ).mockResolvedValue( {
			exitCode: 0,
			stdout: JSON.stringify(
				[ 7, 8 ].map( ( id ) => ( { id, url: `http://site/${ id }.jpg` } ) )
			),
			stderr: '',
		} );
		const text = await run( writePaintedPageTool, { nameOrPath: 'My Site' } );
		expect( text ).toContain( '2 of 2 valid' );
		const theme = path.join( folder, 'wp-content/themes/lumen-yoga' );
		expect( await readFile( path.join( theme, 'parts/footer.html' ), 'utf8' ) ).toContain(
			'Portland'
		);
		const home = await readFile( path.join( folder, '.design/home.html' ), 'utf8' );
		expect( home ).not.toContain( 'Portland' );
		expect( home ).toContain( '"id":7,"sizeSlug":"full","url":"http://site/7.jpg"' );
		// The theme holds only the image its own footer shows, and takes its colors from theme.json.
		expect( await readdir( path.join( theme, 'assets/images' ) ) ).toEqual( [ 'foot.jpg' ] );
		expect( await readFile( path.join( theme, 'assets/page.css' ), 'utf8' ) ).toContain(
			'--color-primary:var(--wp--preset--color--primary)'
		);
	} );

	it( 'says when a list of the site’s posts came out as fixed text', async () => {
		await run( paintHeroesTool, heroes );
		await run( settleBrandTool, { nameOrPath: 'My Site', hero: 1 } );
		await run( paintSectionsTool, {
			nameOrPath: 'My Site',
			sections: [
				{ ...section( 'writing' ), postType: 'post', postCount: 10 },
				section( 'footer', true ),
			],
		} );
		expect( await run( writePaintedPageTool, { nameOrPath: 'My Site' } ) ).toContain(
			'a query loop of 10 post entries'
		);
		const parts = vi.mocked( designer.writePage ).mock.calls[ 0 ][ 1 ].parts;
		expect( parts.map( ( { posts } ) => posts ) ).toEqual( [
			undefined,
			{ type: 'post', count: 10 },
			undefined,
		] );
	} );

	it( 'asks for a shorter answer when one is cut off', async () => {
		const answer = { text: 'cut', usage: { inputTokens: 1, outputTokens: 2 } };
		const complete = vi
			.fn< Completer >()
			.mockResolvedValueOnce( { ...answer, cutOff: true } )
			.mockResolvedValueOnce( { ...answer, text: 'whole' } );
		host.completer = async () => complete;
		const { caps, spend } = await designerCapabilities( host, () => {} );
		const messages = [ { role: 'user' as const, content: 'Write it' } ];
		expect( await caps.text( { operation: 'write', instructions: '', messages } ) ).toBe( 'whole' );
		expect( complete.mock.calls[ 1 ][ 0 ].messages ).toHaveLength( 2 );
		expect( spend.outputTokens ).toBe( 4 );
	} );

	it( 'carries on from the sections written before it failed', async () => {
		await paintSite( 1 );
		const draft = {
			pageCss: '.container{}',
			parts: {
				hero: {
					html: '<p>Kept</p>',
					css: '',
					assets: [ { name: 'hero-a.png', bytes: painting, mediaType: 'image/png' } ],
					collisions: [],
				},
			},
		};
		vi.mocked( designer.writePage ).mockImplementationOnce( async ( _caps, page ) => {
			await page.keep?.( draft );
			throw new Error( 'the model is busy' );
		} );
		await expect( run( writePaintedPageTool, { nameOrPath: 'My Site' } ) ).rejects.toThrow(
			'the model is busy'
		);
		await run( writePaintedPageTool, { nameOrPath: 'My Site' } );
		const again = vi.mocked( designer.writePage ).mock.calls[ 1 ][ 1 ].draft;
		expect( again?.pageCss ).toBe( draft.pageCss );
		expect( Buffer.from( again!.parts.hero.assets[ 0 ].bytes ) ).toEqual( Buffer.from( painting ) );
	} );

	it( 'leaves a theme it did not make alone', async () => {
		const other = path.join( folder, 'wp-content/themes/lumen-yoga' );
		await mkdir( other, { recursive: true } );
		await writeFile( path.join( other, 'style.css' ), '/* Theme Name: Mine */' );
		await paintSite( 1 );
		expect( await run( writePaintedPageTool, { nameOrPath: 'My Site' } ) ).toContain(
			'"lumen-yoga-2"'
		);
		expect( await readFile( path.join( other, 'style.css' ), 'utf8' ) ).toContain( 'Mine' );
	} );

	it( 'is offered where images and model calls are, with the skill, and nowhere else', () => {
		const names = ( tools: { name: string }[] ) => tools.map( ( tool ) => tool.name );
		const chat = { tracks: {} as never, imageGeneration: true };
		const offered = names( resolveConversationTools( host, chat ) );
		expect( offered ).toContain( 'paint_heroes' );
		expect( offered.filter( ( name ) => getToolDisplayName( name ) === name ) ).toEqual( [] );
		expect(
			names( resolveConversationTools( host, { ...chat, imageGeneration: false } ) )
		).not.toContain( 'paint_heroes' );
		// An outside agent that makes its other images itself, so generate_images is left out.
		const outside = resolveExternalTools( host, { imageGeneration: false } );
		expect( names( outside ) ).toEqual( expect.arrayContaining( names( WORK_OF_ART_TOOLS ) ) );
		expect( outside[ 0 ].description ).toContain( '- work-of-art: ' );
		delete host.completer;
		expect( names( resolveConversationTools( host, chat ) ) ).not.toContain( 'paint_heroes' );
		expect( names( resolveExternalTools( host ) ) ).not.toContain( 'paint_heroes' );
	} );
} );
