import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as designer from '@studio/agent/core/designer';
import { compose, encode } from '@studio/images';
import { getToolDisplayName } from '@studio/agent/protocol/tools';
import { designerCapabilities } from '@studio/agent/core/designer/capabilities';
import { pageJobs } from '@studio/agent/core/page-jobs';
import {
	answerDesignTool,
	checkPageTool,
	cutPicturesTool,
	paintHeroesTool,
	paintSectionsTool,
	preparePageTool,
	publishPageTool,
	settleBrandTool,
	WORK_OF_ART_TOOLS,
} from '@studio/agent/core/tools/work-of-art';
import '@studio/agent/node/platform';
import { resolveConversationTools, resolveExternalTools } from '@studio/agent/node/tools';
import { createFakeHost, fakeSite } from './fake-host';
import type { Completer, ImageGenerator } from '@studio/agent/node';

vi.mock( '@studio/agent/core/designer', async ( original ) => ( {
	...( await original< typeof designer >() ),
	writeConcepts: vi.fn(),
	paintBrand: vi.fn(),
	openingLayout: vi.fn(),
	paintOpening: vi.fn(),
	drawOption: vi.fn(),
	settleBrand: vi.fn(),
	directSection: vi.fn(),
	paintSection: vi.fn(),
	paintPlate: vi.fn(),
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

const face = { family: 'Georgia', weight: 400 };
const TOKENS = {
	color: {
		palette: [ { slug: 'primary', hex: '#224466' } ],
		background: '#ffffff',
		foreground: '#111111',
		primary: '#224466',
		primaryForeground: '#ffffff',
	},
	spacing: { canvasWidth: 1536, sectionPadding: 96 },
	typography: {
		fontFamilies: { display: face, body: face },
		fontSizes: { display: 96, h1: 64, h2: 48, h3: 32, body: 16, small: 12, nav: 16, button: 16 },
	},
};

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
		painting = await encode(
			compose( { width: 8, height: 8, background: '#224466' } ),
			'image/png'
		);
		const look = ( name: string ) => ( {
			tokens: { ...TOKENS, name },
			fonts: { display: { weights: [] }, body: { weights: [] } },
		} );
		vi.mocked( designer.writeConcepts ).mockImplementation( async ( _caps, { count } ) =>
			[ 'Morning', 'Noon', 'Evening', 'Night' ].slice( 0, count ).map( concept )
		);
		vi.mocked( designer.paintBrand ).mockImplementation(
			async ( _caps, { concept: { name } } ) =>
				( { ...look( name ), board: painting, devices: painting, unpainted: [] } ) as never
		);
		vi.mocked( designer.drawOption ).mockResolvedValue( painting );
		vi.mocked( designer.openingLayout ).mockResolvedValue( 'One wall.' );
		vi.mocked( designer.paintOpening ).mockResolvedValue( painting );
		vi.mocked( designer.settleBrand ).mockImplementation(
			async ( _caps, { tokens, fonts } ) =>
				( { tokens, fonts, designMd: DESIGN, siteDesignMd: DESIGN } ) as never
		);
		vi.mocked( designer.directSection ).mockImplementation(
			async ( _caps, _identity, request ) =>
				( { beat: 'Still', scene: 'A scene', copy: request.words } ) as never
		);
		vi.mocked( designer.paintSection ).mockResolvedValue( painting );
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
		await run( paintSectionsTool, { nameOrPath: 'My Site', repaint: [ 'footer' ] } );
		expect( designer.paintSection ).toHaveBeenCalledOnce();
		expect( designer.directSection ).toHaveBeenCalledOnce();
	} );

	const writePageFiles = async ( files: Record< string, string > = {} ) => {
		const page = path.join( folder, '.design/page' );
		await mkdir( page, { recursive: true } );
		const parts = {
			'page.css': '.container{width:100%}',
			'header.html': '<div class="s-header"><p>Lumen</p></div>',
			'hero.html': '<section class="s-hero"><h1>Breathe</h1></section>',
			'footer.html': '<footer class="s-footer"><p>Portland</p></footer>',
			'header.css': '',
			'hero.css': '',
			'footer.css': '',
			...files,
		};
		for ( const [ name, content ] of Object.entries( parts ) ) {
			await writeFile( path.join( page, name ), content );
		}
	};

	it( 'publishes the page, with the header and footer as parts the other pages share', async () => {
		await paintSite( 2 );
		await writePageFiles( {
			'hero.html': '<figure><img src="assets/hero-a.jpg" alt=""></figure>',
			'footer.html': '<footer><p>Portland</p><img src="assets/footer-a.jpg"></footer>',
		} );
		await expect( run( publishPageTool, { nameOrPath: 'My Site' } ) ).rejects.toThrow(
			'hero-a.jpg, footer-a.jpg'
		);
		const box = { from: 'plate', x: 0, y: 0, width: 4, height: 4 };
		const cut = await run( cutPicturesTool, {
			nameOrPath: 'My Site',
			pictures: [ 'hero', 'footer' ].map( ( id ) => ( {
				...box,
				section: id,
				file: `${ id }-a.jpg`,
			} ) ),
		} );
		expect( cut ).toMatch( /^assets\/hero-a\.jpg: edges #/ );
		vi.mocked( host.sites.wpCli ).mockResolvedValue( {
			exitCode: 0,
			stdout: JSON.stringify(
				[ 7, 8 ].map( ( id ) => ( { id, url: `http://site/${ id }.jpg` } ) )
			),
			stderr: '',
		} );
		expect( await run( publishPageTool, { nameOrPath: 'My Site' } ) ).toContain( '2 of 2 valid' );
		const theme = path.join( folder, 'wp-content/themes/lumen-yoga' );
		const part = ( name: string ) => readFile( path.join( theme, 'parts', name ), 'utf8' );
		expect( await part( 'header.html' ) ).toContain( 'Lumen' );
		expect( await part( 'footer.html' ) ).toContain( 'Portland' );
		const home = await readFile( path.join( folder, '.design/home.html' ), 'utf8' );
		expect( home ).not.toContain( 'Portland' );
		expect( home ).toContain( '"id":7,"sizeSlug":"full","url":"http://site/7.jpg"' );
		// The theme holds only the image its own footer shows, and takes its colors from theme.json.
		expect( await readdir( path.join( theme, 'assets/images' ) ) ).toEqual( [ 'footer-a.jpg' ] );
		expect( await readFile( path.join( theme, 'assets/page.css' ), 'utf8' ) ).toContain(
			'--color-primary:var(--wp--preset--color--primary)'
		);
	} );

	it( 'draws the opening under the header, beside its painting', async () => {
		await paintSite( 1 );
		await writePageFiles( { 'hero.html': '<p>Breathe</p><img src="assets/hero-b.jpg">' } );
		const render = vi.spyOn( pageJobs, 'renderDocument' ).mockImplementation( async ( { views } ) =>
			views.map( ( [ width, screen ] ) => ( {
				width,
				screen,
				png: painting,
				height: 8,
				overflow: width === 390 ? 12 : 0,
				measured: [],
			} ) )
		);
		const { content } = await checkPageTool.handler( { nameOrPath: 'My Site', ids: [ 'hero' ] }, {
			host,
			onProgress: () => {},
		} as never );
		expect( content.map( ( { type } ) => type ) ).toEqual( [ 'text', 'image', 'image' ] );
		expect( content[ 0 ] ).toMatchObject( {
			text: expect.stringMatching( /390px wide.*scrolls 12px[\s\S]*Not cut yet: hero-b\.jpg/ ),
		} );
		expect( render.mock.calls[ 0 ][ 0 ].html ).toMatch( /Lumen[\s\S]*Breathe/ );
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
		const { content } = await preparePageTool.handler( { nameOrPath: 'My Site' }, {
			host,
			onProgress: () => {},
		} as never );
		expect( content.filter( ( { type } ) => type === 'image' ) ).toHaveLength( 3 );
		expect( JSON.stringify( content ) ).toContain( 'live: post:10' );
		await writePageFiles( { 'writing.html': '<p>Fixed</p>', 'writing.css': '' } );
		expect( await run( publishPageTool, { nameOrPath: 'My Site' } ) ).toContain(
			'a query loop of 10 post entries'
		);
	} );

	it( 'designs with the model the user picked, until they start over', async () => {
		const completer = vi.fn( async ( _picked?: string ) => vi.fn< Completer >() );
		host.completer = completer;
		await run( paintHeroesTool, { ...heroes, designWith: 'wpcom' } );
		await run( settleBrandTool, { nameOrPath: 'My Site', hero: 1 } );
		await run( paintHeroesTool, { ...heroes, designWith: '', feedback: 'Bolder' } );
		await run( paintHeroesTool, { ...heroes, designWith: '' } );
		expect( completer.mock.calls.map( ( [ picked ] ) => picked ) ).toEqual( [
			'wpcom',
			'wpcom',
			'wpcom',
			undefined,
		] );
	} );

	it( 'has the agent of another app design, and goes on with its answers', async () => {
		host.agentDesigns = true;
		host.completer = vi.fn();
		const ask = ( operation: string, content: string ) => ( {
			operation,
			instructions: 'Design well.',
			messages: [ { role: 'user' as const, content } ],
		} );
		vi.mocked( designer.writeConcepts ).mockImplementation( async ( caps ) => [
			concept( await caps.text( ask( 'concepts', 'Which idea?' ) ) ),
		] );
		vi.mocked( designer.openingLayout ).mockImplementation( ( caps ) =>
			caps.text( ask( 'composition', 'Which layout?' ) )
		);
		const said = async ( tool: Parameters< typeof run >[ 0 ], args: unknown ) =>
			( await tool.handler( args as never, { host, onProgress: () => {} } as never ) ).content
				.map( ( part ) => ( part as { text: string } ).text )
				.join( '\n' );
		const idOf = ( text: string ) => /# Question (q\d+)/u.exec( text )![ 1 ];
		const answer = ( text: string, value: string ) =>
			said( answerDesignTool, { answers: [ { question: idOf( text ), answer: value } ] } );

		const first = await said( paintHeroesTool, { ...heroes, options: 1 } );
		expect( first ).toContain( 'Which idea?' );
		const second = await answer( first, 'Dawn' );
		expect( second ).toContain( 'Which layout?' );
		// The instructions both questions follow are given once.
		expect( second ).not.toContain( 'Design well.' );
		await expect( answer( second, 'One wall.' ) ).resolves.toContain( 'Opening 1: Dawn' );
		expect( vi.mocked( designer.paintOpening ).mock.lastCall![ 1 ].layout ).toBe( 'One wall.' );
		expect( host.completer ).not.toHaveBeenCalled();
		await expect( answer( second, 'Again' ) ).rejects.toThrow( 'run the step again' );

		await run( paintHeroesTool, { ...heroes, designWith: 'wpcom' } ).catch( () => {} );
		expect( host.completer ).toHaveBeenCalledWith( 'wpcom' );
	} );

	it( 'asks for a shorter answer when one is cut off', async () => {
		const answer = { text: 'cut', usage: { inputTokens: 1, outputTokens: 2 } };
		const complete = vi
			.fn< Completer >()
			.mockResolvedValueOnce( { ...answer, cutOff: true } )
			.mockResolvedValueOnce( { ...answer, text: 'whole' } );
		host.completer = async () => complete;
		const { caps, spend } = await designerCapabilities( { host, onProgress: () => {} } );
		const messages = [ { role: 'user' as const, content: 'Write it' } ];
		expect( await caps.text( { operation: 'write', instructions: '', messages } ) ).toBe( 'whole' );
		expect( complete.mock.calls[ 1 ][ 0 ].messages ).toHaveLength( 2 );
		expect( spend.outputTokens ).toBe( 4 );
	} );

	it( 'leaves a theme it did not make alone', async () => {
		const other = path.join( folder, 'wp-content/themes/lumen-yoga' );
		await mkdir( other, { recursive: true } );
		await writeFile( path.join( other, 'style.css' ), '/* Theme Name: Mine */' );
		await paintSite( 1 );
		await writePageFiles();
		expect( await run( publishPageTool, { nameOrPath: 'My Site' } ) ).toContain( '"lumen-yoga-2"' );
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
		expect(
			names( resolveConversationTools( host, { ...chat, visionEnabled: false } ) )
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
