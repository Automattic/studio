import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { type TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { vi } from 'vitest';
import { validateBlocks } from '@studio/agent/core/block-validator';
import { auditPerformance } from '@studio/agent/core/performance-audit';
import { auditSeo } from '@studio/agent/core/seo-audit';
import { getSharedBrowser } from '@studio/agent/node/browser-utils';
import {
	resolveConversationTools,
	resolveExternalTools,
	resolveStudioTools,
	studioToolDefinitions,
	withChatArtifactEmission,
	type StudioToolsOptions,
} from '@studio/agent/node/tools';
import {
	bindTool,
	LOCAL_CHANGE,
	READ_ONLY,
	REMOTE_READ,
	type AnyStudioAgentTool,
} from '@studio/agent/core/tools/define-tool';
import { enrichPreviewListOutput } from '@studio/agent/node/tools/list-previews';
import { createGenerateImagesTool } from '@studio/agent/core/tools/generate-images';
import { createTakeScreenshotTool } from '@studio/agent/core/tools/take-screenshot';
import { splitCommandArgs } from '@studio/agent/core/tools/wp-cli';
import { openSite } from '@studio/agent/core/site-access';
import { createFakeHost, fakeRemoteSite, fakeSite } from './fake-host';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { LiveSiteAccess } from '@studio/providers';

vi.mock( '@studio/agent/core/block-validator', () => ( {
	serializeBlocks: vi.fn(),
	validateBlocks: vi.fn(),
} ) );

vi.mock( '@studio/agent/core/performance-audit', () => ( {
	auditPerformance: vi.fn(),
} ) );

vi.mock( '@studio/agent/core/seo-audit', () => ( {
	auditSeo: vi.fn(),
} ) );

vi.mock( '@studio/agent/node/browser-utils', () => ( {
	getSharedBrowser: vi.fn(),
} ) );

describe( 'Studio AI MCP tools', () => {
	const mockSite = fakeSite;
	let host: StudioAgentHost;

	const getTool = ( name: string, liveSite?: LiveSiteAccess ) => {
		const tool = studioToolDefinitions( host ).find( ( definition ) => definition.name === name );
		expect( tool ).toBeDefined();
		return bindTool( tool!, host, undefined, liveSite );
	};
	const validateExternal = ( args: Record< string, unknown > ) =>
		resolveExternalTools( host )
			.find( ( tool ) => tool.name === 'validate_blocks' )!
			.rawHandler( args as never );

	it( 'checks the core/html policy before opening the editor', async () => {
		const result = await validateExternal( {
			nameOrPath: 'My Site',
			content:
				'<!-- wp:html --><form><label>Email<input type="email" /></label></form><!-- /wp:html -->',
		} );
		expect( getTextContent( result ) ).toContain( 'Editor validation was skipped' );
		expect( validateBlocks ).not.toHaveBeenCalled();
	} );

	it( 'uses the supplied baseline for explicit validation of an external edit', async () => {
		const existing = '<!-- wp:html --><form><input type="email"></form><!-- /wp:html -->';
		const original = '<!-- wp:paragraph --><p class="extra">Hello &copy;</p><!-- /wp:paragraph -->';
		const fixed = '<!-- wp:paragraph --><p>Hello ©</p><!-- /wp:paragraph -->';
		const valid = { totalBlocks: 1, validBlocks: 1, invalidBlocks: 0, results: [] };
		vi.mocked( validateBlocks ).mockResolvedValue( {
			...valid,
			validBlocks: 0,
			invalidBlocks: 1,
			proposedFix: { fixedContent: fixed, report: valid },
		} );
		const result = await validateExternal( {
			nameOrPath: 'My Site',
			previousContent: existing,
			content: `${ existing }\n\n${ original }`,
		} );
		expect( validateBlocks ).toHaveBeenCalledExactlyOnceWith(
			original,
			mockSite.url,
			expect.anything()
		);
		expect( getTextContent( result ) ).toContain( `+${ fixed }` );
		expect( getTextContent( result ) ).toContain( `${ existing }\n\n${ fixed }` );
	} );

	const withUi = () => {
		const ui = { showArtifact: vi.fn(), reloadPreview: vi.fn() };
		host.ui = ui;
		return ui;
	};

	const getTextContent = ( result: { content?: Array< { type: string; text?: string } > } ) => {
		const firstContent = result.content?.[ 0 ];
		return firstContent && 'text' in firstContent ? firstContent.text : undefined;
	};
	const executeTool = ( tool: AnyStudioAgentTool, args: Record< string, unknown > ) =>
		tool.execute( 'tool-call-1', args as never, new AbortController().signal, () => {} );
	const createMockPage = ( {
		buffer,
		documentHeight,
		scaledBuffer = buffer,
	}: {
		buffer: Buffer;
		documentHeight?: number;
		scaledBuffer?: Buffer;
	} ) => ( {
		emulateMedia: vi.fn(),
		goto: vi.fn(),
		url: () => 'about:blank',
		route: vi.fn(),
		frames: vi.fn( () => [] ),
		waitForLoadState: vi.fn().mockResolvedValue( undefined ),
		evaluate: vi.fn( async ( _script: unknown, args?: { source?: string } ) =>
			args?.source ? scaledBuffer.toString( 'base64' ) : documentHeight
		),
		addStyleTag: vi.fn(),
		screenshot: vi.fn().mockResolvedValue( buffer ),
		close: vi.fn(),
	} );
	const mockScreenshotBrowser = ( ...pages: Array< ReturnType< typeof createMockPage > > ) => {
		const newPage = vi.fn();
		for ( const page of pages ) {
			newPage.mockResolvedValueOnce( page );
		}
		vi.mocked( getSharedBrowser ).mockResolvedValue( { newPage } as never );
	};
	beforeEach( () => {
		vi.resetAllMocks();
		host = createFakeHost( os.tmpdir() );
	} );

	it( 'offers refresh_browser only when a Studio UI shows the preview', async () => {
		const names = () => resolveStudioTools( host ).map( ( tool ) => tool.name );
		expect( names() ).not.toContain( 'refresh_browser' );
		const ui = withUi();
		expect( names() ).toContain( 'refresh_browser' );

		await getTool( 'refresh_browser' ).rawHandler( {} as never );
		expect( ui.reloadPreview ).toHaveBeenCalled();
	} );

	it( 'offers offer_new_chat only when a Studio UI shows its card', async () => {
		const names = () => resolveStudioTools( host ).map( ( tool ) => tool.name );
		expect( names() ).not.toContain( 'offer_new_chat' );
		withUi();
		expect( names() ).toContain( 'offer_new_chat' );

		const result = await getTool( 'offer_new_chat' ).rawHandler( {
			site: 'My Site',
			prompt: 'Build a bakery site',
		} as never );
		expect( result.studioArtifacts ).toEqual( [
			{
				type: 'new-chat-offer',
				widgetProps: { siteId: 'site-123', siteName: 'My Site', prompt: 'Build a bakery site' },
			},
		] );
	} );

	it( 'marks only reads and non-destructive local changes as safe to run without asking', () => {
		const annotations = Object.fromEntries(
			studioToolDefinitions( host ).map( ( tool ) => [ tool.name, tool.annotations ] )
		);
		expect( annotations.site_list ).toEqual( REMOTE_READ );
		expect( annotations.site_info ).toEqual( READ_ONLY );
		expect( annotations.scaffold_theme ).toEqual( LOCAL_CHANGE );
		for ( const name of [
			'site_delete',
			'site_push',
			'site_pull',
			'wp_cli',
			'wpcom_request',
			'send_feedback',
		] ) {
			const { readOnlyHint, destructiveHint, openWorldHint } = annotations[ name ];
			expect( readOnlyHint || ( ! destructiveHint && ! openWorldHint ) ).toBe( false );
		}
	} );

	it( 'declares no tool parameters with patternProperties', () => {
		for ( const tool of studioToolDefinitions( host ) ) {
			expect( JSON.stringify( tool.parameters ), tool.name ).not.toContain( 'patternProperties' );
		}
	} );

	it( 'offers send_feedback and the feedback skill only when the host sends feedback', () => {
		const offered = () => {
			const tools = resolveConversationTools( host, { tracks: {} as never } );
			return {
				tool: tools.some( ( tool ) => tool.name === 'send_feedback' ),
				skill: tools.find( ( tool ) => tool.name === 'Skill' )?.description.includes( 'feedback:' ),
			};
		};
		expect( offered() ).toEqual( { tool: false, skill: false } );
		host.sendFeedback = vi.fn();
		expect( offered() ).toEqual( { tool: true, skill: true } );
	} );

	it( 'leaves out wpcom_request only for hosts that turn it off', () => {
		const names = ( options: StudioToolsOptions ) =>
			resolveStudioTools( host, options ).map( ( tool ) => tool.name );
		expect( names( {} ) ).toContain( 'wpcom_request' );
		expect( names( { wpcomRequest: false } ) ).not.toContain( 'wpcom_request' );
	} );

	it( 'pick_design offers options only when the user can be asked, and draws one otherwise', async () => {
		expect( getTool( 'pick_design' ).description ).not.toContain( 'options: 4' );
		expect(
			resolveStudioTools( host, { canAskUser: true } ).find( ( t ) => t.name === 'pick_design' )
				?.description
		).toContain( 'options: 4' );
		const text =
			getTextContent(
				await executeTool( getTool( 'pick_design' ), { catalog: 'layouts', options: 4 } )
			) ?? '';
		expect( text ).not.toContain( 'Option 1' );
		expect( text ).toContain( 'cannot be asked in this session' );
	} );

	describe( 'take_screenshot', () => {
		let screenshotDirectory: string;

		beforeEach( async () => {
			screenshotDirectory = await mkdtemp( path.join( os.tmpdir(), 'studio-screenshots-' ) );
			host.imagesDirectory = () => screenshotDirectory;
		} );

		afterEach( async () => {
			await rm( screenshotDirectory, { recursive: true, force: true } );
		} );

		it( 'sends the model tall captures scaled down to 2000 px and saves them in full', async () => {
			const desktop = Buffer.from( 'desktop-jpeg' );
			const scaledDesktop = Buffer.from( 'scaled-desktop-jpeg' );
			const mobile = Buffer.from( 'mobile-jpeg' );
			mockScreenshotBrowser(
				createMockPage( { buffer: desktop, documentHeight: 5662, scaledBuffer: scaledDesktop } ),
				createMockPage( { buffer: mobile, documentHeight: 1600 } )
			);

			const result = await getTool( 'take_screenshot' ).rawHandler( {
				url: 'http://localhost:8888/',
				viewport: 'all',
			} as never );

			const text = getTextContent( result );
			expect( text ).toContain( 'desktop: captured full page (5662px tall, shown at 367x2000)' );
			expect( text ).toContain( 'mobile: captured full page (1600px tall)' );
			expect( result.content.slice( 1 ) ).toEqual( [
				{ type: 'image', data: scaledDesktop.toString( 'base64' ), mimeType: 'image/jpeg' },
				{ type: 'image', data: mobile.toString( 'base64' ), mimeType: 'image/jpeg' },
			] );
			expect( result.studioArtifacts ).toHaveLength( 2 );
			const desktopFile = ( await readdir( screenshotDirectory ) ).find( ( name ) =>
				name.startsWith( 'screenshot-desktop-' )
			);
			await expect( readFile( path.join( screenshotDirectory, desktopFile! ) ) ).resolves.toEqual(
				desktop
			);
		} );

		it( 'sends no image to models that cannot view images, and no chat artifact when display is false', async () => {
			mockScreenshotBrowser(
				createMockPage( { buffer: Buffer.from( 'jpeg' ), documentHeight: 900 } )
			);

			const tool = bindTool( createTakeScreenshotTool( { visionEnabled: false } ), host );
			const result = await tool.rawHandler( {
				url: 'http://localhost:8888/',
				display: false,
			} as never );

			expect( result.content.map( ( block ) => block.type ) ).toEqual( [ 'text' ] );
			expect( result.studioArtifacts ).toBeUndefined();
		} );

		const openedUrl = async ( args: Record< string, unknown > ) => {
			const page = createMockPage( {
				buffer: Buffer.from( 'jpeg' ),
				documentHeight: 900,
			} );
			mockScreenshotBrowser( page );
			await getTool( 'take_screenshot' ).rawHandler( args as never );
			return page.goto.mock.calls[ 0 ]?.[ 0 ];
		};

		it( 'screenshots the home page of a site resolved from nameOrPath', async () => {
			const tool = getTool( 'take_screenshot' );
			expect( Value.Check( tool.parameters as TSchema, { nameOrPath: 'My Site' } ) ).toBe( true );

			await expect( openedUrl( { nameOrPath: 'My Site' } ) ).resolves.toBe(
				'http://localhost:8888/'
			);
			expect( host.sites.resolve ).toHaveBeenCalledWith( 'My Site' );
		} );

		it( 'appends a normalized path to the resolved site url', async () => {
			vi.mocked( host.sites.resolve ).mockResolvedValue( {
				...mockSite,
				url: 'http://localhost:8888/',
			} );

			await expect( openedUrl( { nameOrPath: '/sites/my-site', path: 'about' } ) ).resolves.toBe(
				'http://localhost:8888/about'
			);
			await expect( openedUrl( { nameOrPath: 'My Site', path: '//blog/' } ) ).resolves.toBe(
				'http://localhost:8888/blog/'
			);
			expect( host.sites.resolve ).toHaveBeenCalledWith( '/sites/my-site' );
			expect( host.sites.resolve ).toHaveBeenCalledWith( 'My Site' );
		} );

		it( 'errors when neither url nor nameOrPath is provided', async () => {
			const tool = getTool( 'take_screenshot' );
			expect( Value.Check( tool.parameters as TSchema, {} ) ).toBe( true );

			await expect( tool.rawHandler( {} as never ) ).rejects.toThrow(
				'Screenshot failed: Provide either `url` or `nameOrPath`.'
			);
			expect( host.sites.resolve ).not.toHaveBeenCalled();
		} );

		it( 'uses url and ignores nameOrPath when both are given', async () => {
			await expect(
				openedUrl( {
					url: 'http://example.test/exact',
					nameOrPath: 'My Site',
					path: '/about',
				} )
			).resolves.toBe( 'http://example.test/exact' );
			expect( host.sites.resolve ).not.toHaveBeenCalled();
		} );

		it( 'says when the user sees only the saved file path', async () => {
			const note = 'The user does not see this capture';
			const resultWith = async ( options: StudioToolsOptions, display?: boolean ) => {
				mockScreenshotBrowser(
					createMockPage( { buffer: Buffer.from( 'jpeg' ), documentHeight: 900 } )
				);
				const tool = resolveStudioTools( host, options ).find(
					( definition ) => definition.name === 'take_screenshot'
				);
				const result = await tool!.rawHandler( {
					url: 'http://localhost:8888/',
					display,
				} as never );
				return result.content.find( ( block ) => block.type === 'text' )?.text ?? '';
			};
			const imageLink = ( file: string ) => `file://${ file }`;
			expect( await resultWith( {} ) ).toContain( note );
			withUi();
			expect( await resultWith( {} ) ).not.toContain( note );
			host.ui = undefined;
			const linked = await resultWith( { imageLink } );
			expect( linked ).not.toContain( note );
			expect( linked ).toContain(
				`![Screenshot (desktop)](file://${ screenshotDirectory }${ path.sep }`
			);
			expect( await resultWith( { imageLink }, false ) ).not.toContain( '![' );
		} );
	} );

	it( 'inspect_design returns rendered DOM facts for the requested selectors', async () => {
		const report = [
			{
				selector: '.wp-block-button__link',
				matchCount: 1,
				matches: [
					{
						tag: 'a',
						classes: [ 'wp-block-button__link', 'wp-element-button' ],
						boundingBox: { x: 0, y: 0, width: 120, height: 44 },
						computedStyle: {
							position: 'static',
							'margin-top': '0px',
							'padding-top': '12px',
							'background-color': 'rgb(0, 0, 0)',
							'border-style': 'none',
							'border-color': 'rgb(17, 17, 17)',
						},
						ancestors: [ 'div.wp-block-button' ],
					},
				],
			},
		];
		const page = {
			emulateMedia: vi.fn(),
			goto: vi.fn(),
			url: () => 'about:blank',
			route: vi.fn(),
			frames: vi.fn( () => [] ),
			waitForLoadState: vi.fn().mockResolvedValue( undefined ),
			evaluate: vi.fn().mockResolvedValueOnce( undefined ).mockResolvedValueOnce( report ),
			hover: vi.fn(),
			mouse: { move: vi.fn() },
			close: vi.fn(),
		};
		const browser = { newPage: vi.fn().mockResolvedValue( page ) };
		vi.mocked( getSharedBrowser ).mockResolvedValue( browser as never );

		const result = await getTool( 'inspect_design' ).rawHandler( {
			url: 'http://localhost:8888/',
			selectors: [ '.wp-block-button__link' ],
		} as never );

		const parsed = JSON.parse( getTextContent( result )! );
		expect( parsed.viewport ).toBe( 'desktop' );
		expect( parsed.viewportWidth ).toBe( 1040 );
		expect( parsed.selectors[ 0 ].matchCount ).toBe( 1 );
		expect( parsed.selectors[ 0 ].matches[ 0 ].computedStyle ).toEqual( {
			'padding-top': '12px',
			'background-color': 'rgb(0, 0, 0)',
		} );
		expect( parsed.hover ).toBeUndefined();
		expect( page.hover ).not.toHaveBeenCalled();
		expect( page.close ).toHaveBeenCalled();
	} );

	it( 'inspect_design can force a dark color scheme', async () => {
		const report = [ { selector: '.hero', matchCount: 1, matches: [] } ];
		const page = {
			emulateMedia: vi.fn(),
			goto: vi.fn(),
			url: () => 'about:blank',
			route: vi.fn(),
			frames: vi.fn( () => [] ),
			waitForLoadState: vi.fn().mockResolvedValue( undefined ),
			evaluate: vi.fn().mockResolvedValueOnce( undefined ).mockResolvedValueOnce( report ),
			hover: vi.fn(),
			mouse: { move: vi.fn() },
			close: vi.fn(),
		};
		const browser = { newPage: vi.fn().mockResolvedValue( page ) };
		vi.mocked( getSharedBrowser ).mockResolvedValue( browser as never );

		const result = await getTool( 'inspect_design' ).rawHandler( {
			url: 'http://localhost:8888/',
			selectors: [ '.hero' ],
			colorScheme: 'dark',
		} as never );

		const parsed = JSON.parse( getTextContent( result )! );
		expect( parsed.colorScheme ).toBe( 'dark' );
		expect( page.emulateMedia ).toHaveBeenCalledWith( {
			reducedMotion: 'reduce',
			colorScheme: 'dark',
		} );
	} );

	it( 'inspect_design captures hover styles when includeHover is set', async () => {
		const report = [ { selector: '.wp-block-button__link', matchCount: 1, matches: [] } ];
		const page = {
			emulateMedia: vi.fn(),
			goto: vi.fn(),
			url: () => 'about:blank',
			route: vi.fn(),
			frames: vi.fn( () => [] ),
			waitForLoadState: vi.fn().mockResolvedValue( undefined ),
			evaluate: vi
				.fn()
				.mockResolvedValueOnce( undefined )
				.mockResolvedValueOnce( report )
				.mockResolvedValueOnce( { 'background-color': 'rgb(255, 0, 0)' } ),
			hover: vi.fn().mockResolvedValue( undefined ),
			mouse: { move: vi.fn().mockResolvedValue( undefined ) },
			close: vi.fn(),
		};
		const browser = { newPage: vi.fn().mockResolvedValue( page ) };
		vi.mocked( getSharedBrowser ).mockResolvedValue( browser as never );

		const result = await getTool( 'inspect_design' ).rawHandler( {
			url: 'http://localhost:8888/',
			selectors: [ '.wp-block-button__link' ],
			viewport: 'mobile',
			includeHover: true,
		} as never );

		const parsed = JSON.parse( getTextContent( result )! );
		expect( parsed.viewport ).toBe( 'mobile' );
		expect( parsed.viewportWidth ).toBe( 390 );
		expect( page.hover ).toHaveBeenCalledWith( '.wp-block-button__link', expect.anything() );
		expect( parsed.hover[ 0 ].computedStyle[ 'background-color' ] ).toBe( 'rgb(255, 0, 0)' );
	} );

	it( 'emits a site preview artifact when site_create succeeds with chat artifacts enabled', async () => {
		const ui = withUi();
		const tool = resolveStudioTools( host ).find(
			( definition ) => definition.name === 'site_create'
		);
		expect( tool ).toBeDefined();

		const result = await executeTool( tool!, {
			name: 'My Site',
			wpVersion: '6.7',
			phpVersion: '8.3',
		} );

		expect( host.sites.create ).toHaveBeenCalledWith(
			'My Site',
			path.join( os.tmpdir(), 'my-site' ),
			expect.any( Function ),
			{ wpVersion: '6.7', phpVersion: '8.3' }
		);
		expect( ui.showArtifact ).toHaveBeenCalledWith(
			expect.objectContaining( {
				widgets: [
					{
						type: 'site-preview',
						widgetProps: expect.objectContaining( {
							path: '/',
							siteId: 'site-123',
							siteName: 'My Site',
							sitePath: '/sites/my-site',
						} ),
					},
				],
			} )
		);
		expect( getTextContent( result ) ).toContain( '"id": "site-123"' );
		expect( getTextContent( result ) ).toContain( '"name": "My Site"' );
	} );

	describe( 'withChatArtifactEmission', () => {
		const widget = { type: 'media', widgetProps: { mediaKind: 'image' } };
		const makeFakeTool = () => {
			const execute = vi.fn().mockResolvedValue( {
				content: [ { type: 'text', text: 'ok' } ],
				details: { studioArtifacts: [ widget ] },
			} );
			return {
				tool: { name: 'fake_tool', execute } as unknown as AnyStudioAgentTool,
				execute,
			};
		};

		it( 'returns the tool unchanged without a UI', () => {
			const { tool } = makeFakeTool();
			expect( withChatArtifactEmission( tool, undefined ) ).toBe( tool );
		} );

		it( 'does not fail the tool result when artifact emission throws', async () => {
			const { tool } = makeFakeTool();
			const warnSpy = vi.spyOn( console, 'warn' ).mockImplementation( () => {} );
			const ui = withUi();
			ui.showArtifact.mockImplementation( () => {
				throw new Error( 'disk full' );
			} );

			try {
				const wrapped = withChatArtifactEmission( tool, ui );
				const result = await wrapped.execute(
					'tool-call-9',
					{} as never,
					new AbortController().signal,
					() => {}
				);

				expect( result.content ).toEqual( [ { type: 'text', text: 'ok' } ] );
				expect( warnSpy ).toHaveBeenCalledWith(
					expect.stringContaining( '[chat-artifacts] failed to emit artifact for fake_tool' ),
					expect.any( Error )
				);
			} finally {
				warnSpy.mockRestore();
			}
		} );
	} );

	it( 'makes the created site the conversation site', async () => {
		const selectSite = vi.fn();
		host.selectSite = selectSite;

		await getTool( 'site_create' ).rawHandler( { name: 'My Site' } as never );

		expect( selectSite ).toHaveBeenCalledWith( {
			id: 'site-123',
			name: 'My Site',
			path: '/sites/my-site',
			running: true,
		} );
	} );

	it( 'creates a site from a Blueprint in the folder and with the admin it is given', async () => {
		vi.mocked( host.sites.resolve ).mockResolvedValue( { ...mockSite, adminUsername: 'editor' } );

		const result = await getTool( 'site_create' ).rawHandler( {
			name: 'Ipsum',
			blueprint: 'https://example.com/ipsum.zip',
			path: '~/Sites/ipsum',
			fileAccess: 'site-directory',
			domain: 'ipsum.local',
			https: true,
			adminUsername: 'editor',
			adminEmail: 'editor@example.com',
		} as never );

		const sitePath = path.join( os.homedir(), 'Sites', 'ipsum' );
		expect( host.sites.create ).toHaveBeenCalledWith( 'Ipsum', sitePath, expect.any( Function ), {
			blueprint: 'https://example.com/ipsum.zip',
			fileAccess: 'site-directory',
			customDomain: 'ipsum.local',
			enableHttps: true,
			adminUsername: 'editor',
			adminEmail: 'editor@example.com',
		} );
		expect( host.sites.resolve ).toHaveBeenCalledWith( sitePath );
		expect( getTextContent( result ) ).toContain( '"username": "editor"' );
	} );

	it.each( [
		[ { name: 'Ipsum', https: true }, 'HTTPS needs a custom domain' ],
		[ { name: 'Ipsum', path: 'Sites/ipsum' }, 'must be an absolute path' ],
	] )( 'creates no site from %o', async ( args, error ) => {
		await expect( getTool( 'site_create' ).rawHandler( args as never ) ).rejects.toThrow( error );
		expect( host.sites.create ).not.toHaveBeenCalled();
	} );

	it( 'changes the settings it is given and reports the site after the change', async () => {
		vi.mocked( host.sites.resolve )
			.mockResolvedValueOnce( mockSite )
			.mockResolvedValueOnce( { ...mockSite, name: 'Renamed' } );

		const result = await getTool( 'site_set' ).rawHandler( {
			nameOrPath: 'My Site',
			name: 'Renamed',
			phpVersion: '8.3',
			domain: '',
			https: false,
			debugLog: true,
		} as never );

		expect( host.sites.set ).toHaveBeenCalledWith(
			mockSite,
			{
				name: 'Renamed',
				phpVersion: '8.3',
				customDomain: '',
				enableHttps: false,
				debugLog: true,
			},
			expect.any( Function )
		);
		expect( host.sites.resolve ).toHaveBeenLastCalledWith( mockSite.path );
		expect( getTextContent( result ) ).toContain( '"name": "Renamed"' );
		expect( getTextContent( result ) ).toContain( '"adminUsername": "admin"' );
	} );

	it( 'tells the agent when a deleted site left its files on disk', async () => {
		vi.mocked( host.sites.delete ).mockResolvedValueOnce( {
			warnings: [ 'The site files could not be moved to trash.' ],
		} );

		const result = await getTool( 'site_delete' ).rawHandler( {
			sites: [ 'My Site' ],
			deleteFiles: true,
		} as never );

		expect( host.sites.delete ).toHaveBeenCalledWith( mockSite, true, expect.any( Function ) );
		expect( getTextContent( result ) ).toContain( 'The site files could not be moved to trash.' );
	} );

	describe( 'AskUserQuestion', () => {
		const questions = [
			{ question: 'Which palette?', options: [ { label: 'Coral', description: 'Warm.' } ] },
		];
		const getAskTool = ( onShowQuestions?: () => Promise< void > ) =>
			resolveConversationTools( host, {
				onAskUser: vi.fn().mockResolvedValue( { 'Which palette?': 'Coral' } ),
				onShowQuestions,
				tracks: {} as never,
			} ).find( ( tool ) => tool.name === 'AskUserQuestion' )!;

		it( 'ends the turn once the host shows the questions in the chat', async () => {
			const onShowQuestions = vi.fn().mockResolvedValue( undefined );
			const result = await getAskTool( onShowQuestions ).execute( 'call', { questions } as never );

			expect( onShowQuestions ).toHaveBeenCalledWith( [
				{ ...questions[ 0 ], multiSelect: undefined, allowFreeForm: true },
			] );
			expect( result.terminate ).toBe( true );
		} );

		it( 'waits for the answers on a host that asks inline', async () => {
			const result = await getAskTool().execute( 'call', { questions } as never );

			expect( result.terminate ).toBeUndefined();
			expect( result.content ).toEqual( [
				{ type: 'text', text: JSON.stringify( { 'Which palette?': 'Coral' } ) },
			] );
		} );
	} );

	describe( 'the card a tool shows before it runs', () => {
		const blog = { ...mockSite, id: 'blog', name: 'Blog', path: path.normalize( '/sites/blog' ) };
		const shop = { ...mockSite, id: 'shop', name: 'Shop', path: path.normalize( '/sites/shop' ) };
		const answering = ( answer: string ) =>
			vi.fn( async ( questions: { question: string }[] ) =>
				Object.fromEntries( questions.map( ( { question } ) => [ question, answer ] ) )
			);
		const getTools = ( options: Partial< Parameters< typeof resolveConversationTools >[ 1 ] > ) => {
			const tools = resolveConversationTools(
				{ ...host, sendFeedback: vi.fn() },
				{ tracks: {} as never, ...options }
			);
			return ( name: string, args: unknown ) =>
				tools.find( ( tool ) => tool.name === name )!.execute( 'call', args as never );
		};

		beforeEach( () => {
			vi.mocked( host.sites.resolve ).mockImplementation(
				async ( name ) =>
					[ blog, shop ].find( ( site ) => [ site.name, site.path ].includes( name ) ) ?? mockSite
			);
			vi.mocked( host.sites.delete ).mockResolvedValue( { warnings: [] } );
		} );

		it.each( [
			[ 'site_delete', { sites: [ 'Blog' ] }, () => host.sites.delete ],
			[ 'site_push', { nameOrPath: 'Blog', remoteSite: '1' }, () => host.sync.push ],
			[ 'site_pull', { nameOrPath: 'Blog', remoteSite: '1' }, () => host.sync.pull ],
			[ 'site_import', { nameOrPath: 'Blog', importFile: '/a.zip' }, () => host.sites.import ],
			[ 'preview_delete', { hosts: [ 'a.wp.build' ] }, () => host.previews.delete ],
			[
				'domain_change',
				{ action: 'update_dns', domain: 'a.blog', remove: [ { type: 'A', name: '@' } ] },
				() => host.domains.updateDns,
			],
			[ 'send_feedback', { type: 'bug', message: 'It broke.' }, undefined ],
		] )(
			'%s changes nothing when the user declines or nobody can answer',
			async ( name, args, change ) => {
				for ( const options of [
					{ onAskUser: answering( 'Decline' ) },
					{ onAskUser: answering( 'Approve' ), unattended: true },
				] ) {
					const result = await getTools( options )( name, args );

					expect( options.onAskUser ).toHaveBeenCalledOnce();
					expect( getTextContent( result as never ) ).toMatch( /^Not approved/ );
					if ( change ) {
						expect( change() ).not.toHaveBeenCalled();
					}
				}
			}
		);

		it( 'deletes several sites on one card, and without one in Auto', async () => {
			const onAskUser = answering( 'Approve' );
			const args = { sites: [ 'Blog', 'Shop' ] };

			await getTools( { onAskUser } )( 'site_delete', args );

			expect( onAskUser ).toHaveBeenCalledOnce();
			expect( onAskUser.mock.calls[ 0 ][ 0 ] ).toMatchObject( [
				{
					question: 'Delete 2 sites?',
					confirmation: {
						details: [ `Blog (${ blog.path })`, `Shop (${ shop.path })`, expect.any( String ) ],
					},
				},
			] );
			expect( host.sites.delete ).toHaveBeenCalledTimes( 2 );

			await getTools( { onAskUser, autoMode: true } )( 'site_delete', args );
			expect( onAskUser ).toHaveBeenCalledOnce();
			expect( host.sites.delete ).toHaveBeenCalledTimes( 4 );
		} );

		it( 'lets a turn nobody watches delete the site it created, and no other', async () => {
			vi.mocked( host.sites.create ).mockResolvedValue( undefined );
			const run = getTools( { onAskUser: answering( 'Denied' ), unattended: true } );

			await run( 'site_create', { name: 'Blog', path: '/sites/blog' } );
			await run( 'site_delete', { sites: [ 'Blog' ] } );
			await run( 'site_delete', { sites: [ 'Blog', 'Shop' ] } );

			expect( host.sites.delete ).toHaveBeenCalledOnce();
		} );
	} );

	describe( 'confirm_action', () => {
		const onAskUser = vi.fn();
		const getConfirmAction = ( { autoMode = false, canAsk = true } = {} ) =>
			resolveConversationTools( host, {
				onAskUser: canAsk ? onAskUser : undefined,
				autoMode,
				tracks: {} as never,
			} ).find( ( tool ) => tool.name === 'confirm_action' );
		const action = 'Push “My Site” to myprod.wordpress.com';
		const confirm = () =>
			getConfirmAction()!.rawHandler( {
				action,
				details: [ 'Replaces the remote site’s database.' ],
			} as never );

		it( 'is offered only when the user can be asked', () => {
			expect( getConfirmAction( { canAsk: false } ) ).toBeUndefined();
			expect( getConfirmAction() ).toBeDefined();
		} );

		it( 'shows the card and approves only on the approve option', async () => {
			onAskUser.mockResolvedValueOnce( { [ action ]: 'Approve' } );
			expect( getTextContent( await confirm() ) ).toBe( 'Approved.' );
			expect( onAskUser ).toHaveBeenCalledWith( [
				{
					question: action,
					options: [
						{ label: 'Approve', description: '' },
						{ label: 'Decline', description: '' },
					],
					confirmation: { details: [ 'Replaces the remote site’s database.' ] },
				},
			] );

			onAskUser.mockResolvedValueOnce( { [ action ]: 'Push to staging instead' } );
			expect( getTextContent( await confirm() ) ).toMatch(
				/^Not approved\. The user answered: "Push to staging instead"\. Do not run it/
			);
			onAskUser.mockResolvedValueOnce( {} );
			expect( getTextContent( await confirm() ) ).toMatch( /^Not approved\./ );
		} );

		it( 'keeps the card, declined, and takes the questions away when nobody can answer', async () => {
			const tools = resolveConversationTools( host, {
				onAskUser,
				unattended: true,
				tracks: {} as never,
			} );
			expect( tools.map( ( tool ) => tool.name ) ).not.toContain( 'AskUserQuestion' );

			// The card is still recorded, and what the host answers is not read as the user's words.
			onAskUser.mockResolvedValueOnce( { [ action ]: 'Approve' } );
			const result = await tools
				.find( ( tool ) => tool.name === 'confirm_action' )!
				.rawHandler( { action, details: [] } as never );

			expect( onAskUser ).toHaveBeenCalled();
			expect( getTextContent( result ) ).toMatch( /^Not approved: nobody is watching this run/ );
		} );

		it( 'asks only about grave harm in Auto', () => {
			expect( getConfirmAction()!.description ).not.toContain( 'Auto is on' );
			expect( getConfirmAction( { autoMode: true } )!.description ).toContain( 'Auto is on' );
		} );
	} );

	it( 'reports a failed preview list as an error, not as no previews', async () => {
		vi.mocked( host.previews.list ).mockRejectedValue( new Error( 'Authentication required.' ) );

		await expect(
			getTool( 'preview_list' ).rawHandler( { nameOrPath: 'My Site' } as never )
		).rejects.toThrow( 'Failed to list preview sites: Authentication required.' );
	} );

	it( 'enrichPreviewListOutput tags each preview with type "preview" and an expiry flag', () => {
		const dayMs = 24 * 60 * 60 * 1000;
		const futureDate = Date.now() + 3 * dayMs;
		const enriched = JSON.parse(
			enrichPreviewListOutput( [
				{
					url: 'demo-studio.wp.build',
					atomicSiteId: 12345,
					localSiteId: 'site-123',
					date: futureDate,
					name: 'My Site',
				},
			] )
		);
		expect( enriched ).toEqual( [
			{
				type: 'preview',
				name: 'My Site',
				url: 'https://demo-studio.wp.build',
				shareUrl: 'https://demo-studio.wp.build',
				atomicSiteId: 12345,
				localSiteId: 'site-123',
				date: futureDate,
				isExpired: false,
			},
		] );
	} );

	it( 'lists the remote sites of every provider with what can be synced and how to name them', async () => {
		vi.mocked( host.sync.connectedSites ).mockResolvedValue( [
			{
				provider: 'wpcom',
				site: {
					id: 111,
					localSiteId: 'site-123',
					name: 'My Production Site',
					url: 'https://myprod.wordpress.com',
					isStaging: false,
					isPressable: false,
					environmentType: 'production',
					syncSupport: 'already-connected',
					lastPullTimestamp: null,
					lastPushTimestamp: null,
				},
			},
			{
				provider: 'spacefast',
				site: {
					id: 'spc_1',
					name: 'My Space',
					url: 'https://my-space.space.fast/',
					slug: 'my-space',
					teamId: 'team_1',
					teamName: 'My Team',
					lastPushTimestamp: '2026-11-01T00:00:00Z',
				},
			},
		] );

		const result = await getTool( 'site_connected_remote_sites' ).rawHandler( {
			nameOrPath: 'My Site',
		} as never );

		expect( host.sync.connectedSites ).toHaveBeenCalledWith( mockSite );
		expect( JSON.parse( getTextContent( result ) ?? '[]' ) ).toEqual( [
			{
				type: 'remote-site',
				provider: 'wpcom',
				providerName: 'WordPress.com',
				remoteSite: 'wpcom:111',
				name: 'My Production Site',
				url: 'https://myprod.wordpress.com',
				Environment: 'Production',
				canPush: true,
				canPull: true,
				lastPushTimestamp: null,
				lastPullTimestamp: null,
			},
			{
				type: 'remote-site',
				provider: 'spacefast',
				providerName: 'Spacefast',
				remoteSite: 'spacefast:spc_1',
				name: 'My Space',
				url: 'https://my-space.space.fast/',
				Team: 'My Team',
				canPush: true,
				canPull: false,
				lastPushTimestamp: '2026-11-01T00:00:00Z',
				lastPullTimestamp: null,
			},
		] );
	} );

	it.each( [
		{ isStaging: false, environmentType: 'production', isPressable: false },
		{ isStaging: true, environmentType: 'production', isPressable: false },
		{ isStaging: false, environmentType: 'development', isPressable: true },
		{ isStaging: false, environmentType: null, isPressable: true },
	] )( 'preserves remote environment metadata in sync results: %j', async ( environment ) => {
		const remote = { ...fakeRemoteSite, ...environment, url: 'https://example.wpcomstaging.com' };
		for ( const direction of [ 'push', 'pull' ] as const ) {
			vi.mocked( host.sync[ direction ] ).mockResolvedValue( remote );
			const result = await getTool( `site_${ direction }` ).rawHandler( {
				nameOrPath: 'My Site',
				remoteSite: remote.url,
			} as never );
			const text = getTextContent( result )!;
			expect( text ).toContain( remote.url );
			const metadata = text.match( /Remote environment: (\{.*\})/ );
			expect( metadata, text ).not.toBeNull();
			expect( JSON.parse( metadata![ 1 ] ) ).toEqual( {
				isStaging: environment.isStaging,
				environmentType: environment.environmentType,
			} );
		}
	} );

	it.each( [ 'push', 'pull' ] as const )(
		'keeps a cancelled %s separate from remote completion',
		async ( direction ) => {
			vi.mocked( host.sync[ direction ] ).mockResolvedValue( undefined );
			const result = await getTool( `site_${ direction }` ).rawHandler( {
				nameOrPath: 'My Site',
				remoteSite: 'https://example.wpcomstaging.com',
			} as never );
			expect( getTextContent( result ) ).toBe(
				direction === 'push' ? 'Push cancelled.' : 'Pull cancelled.'
			);
		}
	);

	it( 'pushes over live changes only when told to', async () => {
		const push = getTool( 'site_push' );

		await push.rawHandler( { nameOrPath: 'My Site', remoteSite: '42' } as never );
		await push.rawHandler( {
			nameOrPath: 'My Site',
			remoteSite: '42',
			overwriteLiveChanges: true,
		} as never );

		expect( vi.mocked( host.sync.push ).mock.calls.map( ( call ) => call[ 5 ] ) ).toEqual( [
			{ overwriteLiveChanges: undefined },
			{ overwriteLiveChanges: true },
		] );
	} );

	it.each( [ 'push', 'pull' ] as const )(
		'keeps the provider prefix of the remote site in a %s',
		async ( direction ) => {
			const remoteSite = 'ssh:deploy@example.com:/var/www/html';
			vi.mocked( host.sync[ direction ] ).mockResolvedValue( fakeRemoteSite );

			await getTool( `site_${ direction }` ).rawHandler( {
				nameOrPath: 'My Site',
				remoteSite,
			} as never );

			expect( vi.mocked( host.sync[ direction ] ).mock.lastCall?.[ 2 ] ).toBe( remoteSite );
		}
	);

	it( 'refuses to pull from a provider that can only be published to', async () => {
		await expect(
			getTool( 'site_pull' ).rawHandler( {
				nameOrPath: 'My Site',
				remoteSite: 'spacefast:spc_1',
			} as never )
		).rejects.toThrow( 'Spacefast sites can only be published to, not pulled.' );
		expect( host.sync.pull ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'site_list', {} ],
		[ 'site_info', { nameOrPath: 'My Site' } ],
	] )( 'returns the data of %s in the shape its output schema gives', async ( name, args ) => {
		vi.mocked( host.sites.list ).mockResolvedValue( [
			{
				id: 'site-123',
				name: 'My Site',
				path: '/sites/my-site',
				url: 'http://localhost:8888',
				port: 8888,
				phpVersion: '8.4',
				running: true,
			},
		] );
		const tool = getTool( name );

		const result = await tool.rawHandler( args as never );

		expect( result.structuredContent ).toEqual( JSON.parse( getTextContent( result )! ) );
		expect( [ ...Value.Errors( tool.outputSchema as TSchema, result.structuredContent ) ] ).toEqual(
			[]
		);
	} );

	it( 'site_copy duplicates the site and names the copy', async () => {
		const result = await getTool( 'site_copy' ).rawHandler( { nameOrPath: 'My Site' } );
		expect( host.sites.copy ).toHaveBeenCalledWith( mockSite, expect.any( Function ) );
		expect( getTextContent( result ) ).toContain( '"My Site Copy" in /sites/my-site-copy' );
	} );

	describe( 'site_export', () => {
		it( 'exports a Blueprint to a timestamped zip by default', async () => {
			const result = await getTool( 'site_export' ).rawHandler( {
				nameOrPath: 'My Site',
				mode: 'blueprint',
			} as never );

			expect( host.sites.export ).toHaveBeenCalledWith(
				expect.anything(),
				expect.stringMatching( /studio-blueprint-[\d-T]+\.zip$/ ),
				'blueprint',
				expect.any( Function )
			);
			expect( getTextContent( result ) ).toContain( 'studio-blueprint-' );
		} );

		it( 'refuses a Blueprint that is not a zip', async () => {
			await expect(
				getTool( 'site_export' ).rawHandler( {
					nameOrPath: 'My Site',
					mode: 'blueprint',
					exportFile: '/tmp/site.tar.gz',
				} as never )
			).rejects.toThrow( 'A Blueprint must be a .zip file.' );
			expect( host.sites.export ).not.toHaveBeenCalled();
		} );
	} );

	describe( 'site_list', () => {
		beforeEach( () => {
			vi.mocked( host.sites.list ).mockResolvedValue( [
				{ id: 'site-123', name: 'My Site', running: false },
			] as never );
		} );

		it( 'lists local and WordPress.com sites together', async () => {
			vi.mocked( host.wpcom.token ).mockResolvedValue( 'token' );
			vi.mocked( host.wpcom.sites ).mockResolvedValue( [
				{ id: 111, name: 'My Production Site', url: 'https://myprod.wordpress.com' },
			] );

			const result = await getTool( 'site_list' ).rawHandler( {} as never );

			expect( host.wpcom.sites ).toHaveBeenCalled();
			expect( JSON.parse( getTextContent( result )! ) ).toEqual( {
				local: [ { id: 'site-123', name: 'My Site', running: false } ],
				wordpressCom: {
					signedIn: true,
					sites: [ { id: 111, name: 'My Production Site', url: 'https://myprod.wordpress.com' } ],
				},
			} );
		} );

		it( 'says when the user is not logged in to WordPress.com', async () => {
			vi.mocked( host.wpcom.token ).mockResolvedValue( undefined );

			const result = await getTool( 'site_list' ).rawHandler( {} as never );

			expect( host.wpcom.sites ).not.toHaveBeenCalled();
			expect( JSON.parse( getTextContent( result )! ).wordpressCom ).toEqual( {
				signedIn: false,
				sites: [],
			} );
		} );

		it( 'keeps the local sites when WordPress.com cannot be reached', async () => {
			vi.mocked( host.wpcom.token ).mockResolvedValue( 'token' );
			vi.mocked( host.wpcom.sites ).mockRejectedValue( new Error( 'Failed to fetch' ) );

			const parsed = JSON.parse(
				getTextContent( await getTool( 'site_list' ).rawHandler( {} as never ) )!
			);

			expect( parsed.local ).toHaveLength( 1 );
			expect( parsed.wordpressCom ).toEqual( {
				signedIn: true,
				sites: [],
				error: 'Failed to fetch',
			} );
		} );
	} );

	it( 'updates previews with a normalized hostname', async () => {
		const result = await getTool( 'preview_update' ).rawHandler( {
			nameOrPath: 'My Site',
			host: 'https://demo.wp.build/',
			overwrite: true,
		} as never );

		expect( host.previews.update ).toHaveBeenCalledWith(
			mockSite,
			'demo.wp.build',
			true,
			expect.any( Function ),
			undefined
		);
		expect( getTextContent( result ) ).toBe(
			'Preview site "My Site Preview 1" updated from "My Site": https://demo.wp.build'
		);
	} );

	it( 'returns preview delete failures as tool errors', async () => {
		vi.mocked( host.previews.delete ).mockRejectedValue( new Error( 'Preview site not found.' ) );

		await expect(
			getTool( 'preview_delete' ).rawHandler( {
				hosts: [ 'https://demo.wp.build/' ],
			} as never )
		).rejects.toThrow( 'Failed to delete preview site "demo.wp.build": Preview site not found.' );

		expect( host.previews.delete ).toHaveBeenCalledWith(
			'demo.wp.build',
			expect.any( Function ),
			undefined
		);
	} );

	it( 'wp_cli rejects typographic dash options before dispatching to WP-CLI', async () => {
		await expect(
			getTool( 'wp_cli' ).rawHandler( {
				nameOrPath: 'My Site',
				command:
					'post create --post_type=page --post_title="About" --post_content="Hello world" –porcelain',
			} as never )
		).rejects.toThrow( /typographic dash/ );
		expect( host.sites.wpCli ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'post update 12 tmp/home.html && post delete 11 --force', false ],
		[ 'option get blogname; option get siteurl', false ],
		[ 'post create --post_content="<p>Hi</p>" --porcelain && post list', false ],
		[ 'post list | head -5', false ],
		[ `eval 'echo 1; echo "a && b";'`, true ],
		[ 'option update blogname "Fish && Chips; Co | Ltd"', true ],
		[ 'post create --post_content=<p>a; b && c | d</p>', true ],
	] )( 'wp_cli runs only a single command: %s', async ( command, runs ) => {
		vi.mocked( host.sites.wpCli ).mockResolvedValue( { exitCode: 0, stdout: 'Done', stderr: '' } );
		const result = getTool( 'wp_cli' ).rawHandler( { nameOrPath: 'My Site', command } as never );

		await ( runs ? result : expect( result ).rejects.toThrow( 'Nothing was run' ) );
		expect( host.sites.wpCli ).toHaveBeenCalledTimes( runs ? 1 : 0 );
	} );

	it.each( [
		[
			'keeps unquoted post_content as one trailing literal argument',
			`post create --post_type=page --post_title="About" --post_status=publish --post_content=<!-- wp:paragraph -->
<p>Hello world</p>
<!-- /wp:paragraph -->`,
			[
				'post',
				'create',
				'--post_type=page',
				'--post_title=About',
				'--post_status=publish',
				'--post_content=<!-- wp:paragraph -->\n<p>Hello world</p>\n<!-- /wp:paragraph -->',
			],
		],
		[
			'strips matching outer quotes from trailing post_content',
			'post create --post_type=page --post_title="About" --post_content="Hello world"',
			[ 'post', 'create', '--post_type=page', '--post_title=About', '--post_content=Hello world' ],
		],
		[
			'keeps flags after quoted post_content out of the content',
			'post create --post_title="About" --post_content="Hello world" --porcelain',
			[ 'post', 'create', '--post_title=About', '--post_content=Hello world', '--porcelain' ],
		],
		[
			'keeps flags after empty quoted post_content out of the content',
			'post create --post_title="About" --post_content="" --porcelain',
			[ 'post', 'create', '--post_title=About', '--post_content=', '--porcelain' ],
		],
		[
			'reads backslash-escaped quotes inside double-quoted post_content',
			String.raw`post update 5 --post_content="{\"styles\":{\"color\":{\"background\":\"#1e2a44\"}}}" --porcelain`,
			[
				'post',
				'update',
				'5',
				'--post_content={"styles":{"color":{"background":"#1e2a44"}}}',
				'--porcelain',
			],
		],
		[
			'reads post_content when quotes wrap the whole argument',
			`post update 5 '--post_content={"styles":{"color":{"background":"#1e2a44"}}}' --porcelain`,
			[
				'post',
				'update',
				'5',
				'--post_content={"styles":{"color":{"background":"#1e2a44"}}}',
				'--porcelain',
			],
		],
	] )( 'splitCommandArgs %s', ( _name, command, expected ) => {
		expect( splitCommandArgs( command ) ).toEqual( expected );
	} );

	it( 'reserves media-library attachments, returns at once, and reports failures once the images are done', async () => {
		const sitePath = await mkdtemp( path.join( os.tmpdir(), 'studio-generate-images-' ) );
		const site = { ...mockSite, path: sitePath };
		const uploads = path.join( sitePath, 'wp-content', 'uploads' );
		const themeImage = path.join( sitePath, 'wp-content/themes/acme/assets/images/band.webp' );
		const blocked = path.join( sitePath, 'blocked.webp' );
		await mkdir( blocked );
		const urlOf = ( name: string ) => `http://localhost:8888/wp-content/uploads/2026/09/${ name }`;
		vi.mocked( host.sites.all ).mockResolvedValue( [ mockSite, site ] );
		const generateImages = vi.fn().mockResolvedValue( [
			{ ok: true, bytes: Buffer.from( 'webp' ) },
			{ ok: false, error: 'Timed out' },
			{ ok: true, bytes: Buffer.from( 'webp' ) },
			{ ok: true, bytes: Buffer.from( 'webp' ) },
		] );
		vi.mocked( host.sites.wpCli )
			.mockResolvedValueOnce( {
				exitCode: 0,
				stdout: JSON.stringify( [
					{ id: 7, file: 'wp-content/uploads/2026/09/hero.webp', url: urlOf( 'hero.webp' ) },
					{ id: 8, file: 'wp-content/uploads/2026/09/buns.webp', url: urlOf( 'buns.webp' ) },
					{ id: 9, file: 'wp-content/uploads/2026/09/band.webp', url: urlOf( 'band.webp' ) },
					{ id: 10, file: 'wp-content/uploads/2026/09/blocked.webp', url: urlOf( 'blocked.webp' ) },
				] ),
				stderr: '',
			} )
			.mockResolvedValueOnce( { exitCode: 0, stdout: '', stderr: '' } );

		try {
			host.imageGenerator = async () => generateImages;
			const result = await getTool( 'generate_images' ).rawHandler( {
				images: [
					{ path: path.join( uploads, 'hero.webp' ), subject: 'A café counter at dawn' },
					{ path: path.join( uploads, 'buns.webp' ), subject: 'Cardamom buns on a tray' },
					{ path: themeImage, subject: 'Pebbles on a beach' },
					{ path: blocked, subject: 'Sand dunes' },
				],
			} as never );

			expect( getTextContent( result ) ).toContain(
				`- ${ path.join( uploads, '2026', '09', 'hero.webp' ) }, attachment ID 7, URL ${ urlOf(
					'hero.webp'
				) }`
			);
			expect( await result.pending ).toContain( 'Use the saved Media Library attachment ID 10' );
			expect( await result.pending ).toContain(
				`FAILED ${ path.join( uploads, 'buns.webp' ) }: Timed out`
			);
			await expect(
				readFile( path.join( uploads, '2026', '09', 'hero.webp' ), 'utf8' )
			).resolves.toBe( 'webp' );
			expect( getTextContent( result ) ).toContain(
				`- ${ themeImage }, attachment ID 9, URL ${ urlOf( 'band.webp' ) }`
			);
			await expect( readFile( path.join( uploads, '2026/09/band.webp' ), 'utf8' ) ).resolves.toBe(
				'webp'
			);
			await expect( readFile( themeImage, 'utf8' ) ).resolves.toBe( 'webp' );
			const finalize = vi.mocked( host.sites.wpCli ).mock.calls[ 1 ][ 1 ][ 1 ];
			expect(
				JSON.parse(
					Buffer.from( finalize.match( /base64_decode\( '([^']+)' \)/ )![ 1 ], 'base64' ).toString()
				)
			).toEqual( { ready: [ 7, 9, 10 ], failed: [ 8 ] } );
		} finally {
			await rm( sitePath, { recursive: true, force: true } );
		}
	} );

	it( 'on a live site, reserves the attachments and writes the images on its server', async () => {
		const wpCli = vi
			.fn()
			.mockResolvedValueOnce( {
				exitCode: 0,
				stdout: JSON.stringify( [
					{
						id: 7,
						file: 'wp-content/uploads/2026/12/hero.webp',
						url: 'https://acme.test/hero.webp',
					},
				] ),
				stderr: '',
			} )
			.mockResolvedValueOnce( { exitCode: 0, stdout: '', stderr: '' } );
		const write = vi.fn( async () => undefined );
		const live = {
			path: '/var/www/html',
			url: 'https://acme.test',
			drafts: '/home/deploy/.studio-sync/drafts',
			wpCli,
			files: { write },
			close: vi.fn(),
		} as unknown as LiveSiteAccess;
		host.imageGenerator = async () => async () => [ { ok: true, bytes: Buffer.from( 'webp' ) } ];

		const result = await bindTool(
			createGenerateImagesTool( true ),
			host,
			undefined,
			live
		).rawHandler( {
			images: [ { path: 'wp-content/uploads/hero.webp', subject: 'A café counter at dawn' } ],
		} as never );

		expect( getTextContent( result ) ).toContain(
			'- /var/www/html/wp-content/uploads/2026/12/hero.webp, attachment ID 7, URL https://acme.test/hero.webp'
		);
		expect( await result.pending ).toBeUndefined();
		expect( write ).toHaveBeenCalledWith(
			'/var/www/html/wp-content/uploads/2026/12/hero.webp',
			Buffer.from( 'webp' )
		);
		expect( wpCli ).toHaveBeenCalledTimes( 2 );
	} );

	describe( 'on a live site', () => {
		// A live site whose files are in memory, by their path on the server.
		function memoryLive( files: Record< string, string > = {} ) {
			const at = ( file: string ) => path.posix.resolve( '/var/www/html', file );
			const wpCli = vi.fn( async () => ( { exitCode: 0, stdout: 'Success.', stderr: '' } ) );
			const live = {
				path: '/var/www/html',
				url: 'https://acme.test',
				drafts: '/home/deploy/.studio-sync/drafts',
				wpCli,
				close: vi.fn(),
				files: {
					read: async ( file: string ) => Buffer.from( files[ at( file ) ] ),
					write: async ( file: string, content: string | Uint8Array ) => {
						files[ at( file ) ] = content.toString();
					},
					mkdir: async () => undefined,
					type: async ( file: string ) =>
						files[ at( file ) ] !== undefined
							? 'file'
							: Object.keys( files ).some( ( key ) => key.startsWith( at( file ) + '/' ) )
							? 'directory'
							: undefined,
				},
			} as unknown as LiveSiteAccess;
			return { live, files, wpCli };
		}

		it( 'scaffolds and activates the theme on its server, whatever site the call names', async () => {
			const { live, files, wpCli } = memoryLive( {
				'/var/www/html/wp-content/themes/twentytwentyfive/style.css': '',
			} );

			await getTool( 'scaffold_theme', live ).rawHandler( {
				nameOrPath: 'Acme Production',
				name: 'Acme Studio',
			} as never );

			expect( files[ '/var/www/html/wp-content/themes/acme-studio/style.css' ] ).toContain(
				'Theme Name: Acme Studio'
			);
			expect(
				files[ '/var/www/html/wp-content/themes/acme-studio/templates/index.html' ]
			).toBeDefined();
			expect( wpCli ).toHaveBeenCalledWith( [ 'theme', 'activate', 'acme-studio' ] );
			expect( host.sites.resolve ).not.toHaveBeenCalled();
		} );

		it( 'inspects its pages as its administrator, even at an address on this machine', async () => {
			const { live, wpCli } = memoryLive();
			const cookies = [ { name: 'wordpress_logged_in_x', value: 'admin|1|token|hash' } ];
			wpCli.mockResolvedValueOnce( { exitCode: 0, stdout: JSON.stringify( cookies ), stderr: '' } );
			const addCookies = vi.fn();
			const page = {
				emulateMedia: vi.fn(),
				context: () => ( { addCookies } ),
				addStyleTag: vi.fn(),
				goto: vi.fn(),
				url: () => 'about:blank',
				route: vi.fn(),
				frames: vi.fn( () => [] ),
				waitForLoadState: vi.fn().mockResolvedValue( undefined ),
				evaluate: vi.fn().mockResolvedValue( [] ),
				close: vi.fn(),
			};
			vi.mocked( getSharedBrowser ).mockResolvedValue( {
				newPage: vi.fn().mockResolvedValue( page ),
			} as never );

			const result = await getTool( 'inspect_design', {
				...live,
				url: 'http://localhost:64655',
			} ).rawHandler( { url: 'http://localhost:64655/', selectors: [ 'h1' ] } as never );

			expect( getTextContent( result ) ).not.toContain( 'is not a Studio site' );
			expect( page.goto ).toHaveBeenCalledWith( 'http://localhost:64655/', expect.anything() );
			expect( addCookies ).toHaveBeenCalledWith( [
				{ ...cookies[ 0 ], url: 'http://localhost:64655/' },
			] );
		} );

		it( 'screenshots its pages as its administrator, in one session for all the captures', async () => {
			const { live, wpCli } = memoryLive();
			const cookies = [ { name: 'wordpress_logged_in_x', value: 'admin|1|token|hash' } ];
			wpCli.mockResolvedValueOnce( { exitCode: 0, stdout: JSON.stringify( cookies ), stderr: '' } );
			const addCookies = vi.fn();
			const page = () => ( {
				...createMockPage( { buffer: Buffer.from( 'jpeg' ), documentHeight: 900 } ),
				context: () => ( { addCookies } ),
			} );
			mockScreenshotBrowser( page(), page() );

			await getTool( 'take_screenshot', live ).rawHandler( {
				url: 'https://acme.test/pricing/',
				viewport: 'all',
			} as never );

			expect( addCookies ).toHaveBeenCalledTimes( 2 );
			expect( addCookies ).toHaveBeenCalledWith( [
				{ ...cookies[ 0 ], url: 'https://acme.test/' },
			] );
			expect( wpCli ).toHaveBeenCalledTimes( 1 );
		} );

		it.each( [
			[ 'the home page of a theme Studio made', {}, {}, true ],
			[ 'another page', { path: '/pricing/' }, {}, false ],
			[ 'a mobile capture', { viewport: 'mobile' }, {}, false ],
			[ 'a call that keeps the thumbnail', { themeScreenshot: false }, {}, false ],
			[ 'a theme from elsewhere', {}, { 'style.css': 'Theme Name: Acme' }, false ],
			[ 'a theme with its own thumbnail', {}, { 'screenshot.png': 'png' }, false ],
		] )( 'decides on the theme thumbnail for %s', async ( _, args, themeFiles, saves ) => {
			const theme = '/var/www/html/wp-content/themes/acme/';
			const { live, files, wpCli } = memoryLive( {
				[ `${ theme }style.css` ]: 'Description: A custom block theme scaffolded by Studio Code.',
				...Object.fromEntries(
					Object.entries( themeFiles ).map( ( [ name, text ] ) => [ theme + name, text ] )
				),
			} );
			wpCli.mockImplementation( async ( command?: string[] ) => ( {
				exitCode: 0,
				stdout: command?.[ 0 ] === 'option' ? 'acme\n' : '[]',
				stderr: '',
			} ) );
			mockScreenshotBrowser( {
				...createMockPage( { buffer: Buffer.from( 'jpeg' ), documentHeight: 900 } ),
				context: () => ( { addCookies: vi.fn() } ),
			} as never );

			await getTool( 'take_screenshot', live ).rawHandler( {
				nameOrPath: 'Acme',
				...args,
			} as never );

			expect( files[ `${ theme }screenshot.jpg` ] ).toBe( saves ? 'jpeg' : undefined );
		} );

		it( 'audits its pages for SEO as its administrator', async () => {
			const { live } = memoryLive();
			vi.mocked( auditSeo ).mockResolvedValue( { url: 'https://acme.test/' } as never );

			await getTool( 'rank_me_up', live ).rawHandler( { nameOrPath: 'Acme Production' } as never );

			expect( auditSeo ).toHaveBeenCalledWith(
				'https://acme.test',
				'/',
				expect.objectContaining( { signIn: expect.any( Function ), siteCertificate: false } )
			);
		} );

		it.each( [
			{ page: 'a public site', hidden: '0', args: {}, measuredAs: 'visitor' },
			{ page: 'a private or coming soon site', hidden: '1', args: {}, measuredAs: 'administrator' },
			{ page: 'wp-admin', hidden: '0', args: { path: '/wp-admin/' }, measuredAs: 'administrator' },
			{
				page: 'a page visitors are kept from',
				hidden: '0',
				args: { signedIn: true },
				measuredAs: 'administrator',
			},
		] )( 'audits the speed of $page as its $measuredAs', async ( { hidden, args, measuredAs } ) => {
			const { live, wpCli } = memoryLive();
			wpCli.mockResolvedValue( { exitCode: 0, stdout: hidden, stderr: '' } );
			vi.mocked( auditPerformance ).mockResolvedValue( { url: 'https://acme.test/' } as never );

			const result = await getTool( 'need_for_speed', live ).rawHandler( {
				nameOrPath: 'Acme Production',
				...args,
			} as never );

			expect( vi.mocked( auditPerformance ).mock.lastCall?.[ 2 ]?.signIn ).toEqual(
				measuredAs === 'administrator' ? expect.any( Function ) : undefined
			);
			expect( JSON.parse( getTextContent( result )! ) ).toMatchObject( { measuredAs } );
		} );

		it( 'signs its pages in with session cookies that WP-CLI makes', async () => {
			const { live, wpCli } = memoryLive();
			const cookies = [ { name: 'wordpress_logged_in_x', value: 'admin|1|token|hash' } ];
			wpCli.mockResolvedValueOnce( { exitCode: 0, stdout: JSON.stringify( cookies ), stderr: '' } );
			const site = await openSite( { host, liveSite: live }, 'Acme Production' );

			expect( typeof site.signIn === 'function' && ( await site.signIn() ) ).toEqual( cookies );
			expect( wpCli ).toHaveBeenCalledWith( [
				'eval',
				expect.stringContaining( 'LOGGED_IN_COOKIE' ),
			] );
		} );
	} );

	describe( 'scaffold_theme', () => {
		let tempSiteRoot: string;
		let scaffoldSite: typeof mockSite;

		beforeEach( async () => {
			tempSiteRoot = await mkdtemp( path.join( os.tmpdir(), 'studio-scaffold-theme-' ) );
			await mkdir( path.join( tempSiteRoot, 'wp-content', 'themes' ), { recursive: true } );
			scaffoldSite = { ...mockSite, path: tempSiteRoot };
			vi.mocked( host.sites.resolve ).mockResolvedValue( scaffoldSite );
			vi.mocked( host.sites.isRunning ).mockResolvedValue( false );
		} );

		afterEach( async () => {
			vi.unstubAllGlobals();
			await rm( tempSiteRoot, { recursive: true, force: true } );
		} );

		it( 'creates the expected files and directories under wp-content/themes/<slug>', async () => {
			const result = await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
			} as never );

			const themeDir = path.join( tempSiteRoot, 'wp-content', 'themes', 'acme-studio' );
			const expectedFiles = [
				'style.css',
				'theme.json',
				'functions.php',
				'templates/index.html',
				'templates/single.html',
				'templates/page.html',
				'templates/archive.html',
				'templates/404.html',
				'parts/header.html',
				'parts/footer.html',
			];
			for ( const rel of expectedFiles ) {
				await expect( stat( path.join( themeDir, rel ) ) ).resolves.toBeDefined();
			}

			const fontsDir = await stat( path.join( themeDir, 'assets', 'fonts' ) );
			expect( fontsDir.isDirectory() ).toBe( true );
			const patternsDir = await stat( path.join( themeDir, 'patterns' ) );
			expect( patternsDir.isDirectory() ).toBe( true );

			const styleCss = await readFile( path.join( themeDir, 'style.css' ), 'utf8' );
			expect( styleCss ).toContain( 'Theme Name: Acme Studio' );
			expect( styleCss ).toContain( 'Text Domain: acme-studio' );
			expect( styleCss ).toContain( 'scaffolded by Studio Code' );
			expect( styleCss ).not.toContain( 'Template:' );
			expect( styleCss ).toContain( '.wp-site-blocks > * + * {' );
			expect( styleCss ).toContain( 'margin-block-start: 0;' );
			expect( styleCss ).toContain( '.wp-site-blocks main {' );
			expect( styleCss ).toContain( '.wp-site-blocks main.is-flush {' );

			const pageNoTitle = await readFile(
				path.join( themeDir, 'templates', 'page-no-title.html' ),
				'utf8'
			);
			expect( pageNoTitle ).toContain( '{"tagName":"main","className":"is-flush"}' );

			for ( const template of await readdir( path.join( themeDir, 'templates' ) ) ) {
				const markup = await readFile( path.join( themeDir, 'templates', template ), 'utf8' );
				expect( markup.match( /<!-- wp:template-part .*?-->/g ) ).toEqual( [
					'<!-- wp:template-part {"slug":"header","tagName":"header"} /-->',
					'<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->',
				] );
			}

			const themeJson = JSON.parse(
				await readFile( path.join( themeDir, 'theme.json' ), 'utf8' )
			) as Record< string, unknown >;
			expect( themeJson.version ).toBe( 3 );
			expect( ( themeJson.settings as Record< string, unknown > ).appearanceTools ).toBe( true );
			expect( themeJson.customTemplates ).toEqual( [
				{ name: 'page-no-title', title: 'Page (no title)', postTypes: [ 'page' ] },
			] );

			const functionsPhp = await readFile( path.join( themeDir, 'functions.php' ), 'utf8' );
			expect( functionsPhp ).toContain( "'acme-studio-style'" );
			expect( functionsPhp ).toContain( "add_editor_style( 'style.css' )" );

			expect( getTextContent( result ) ).toContain(
				"Block theme 'Acme Studio' scaffolded at wp-content/themes/acme-studio/."
			);
			expect( getTextContent( result ) ).toContain( 'wp theme activate acme-studio' );
			expect( getTextContent( result ) ).toContain(
				`<file path="templates/page-no-title.html">\n${ pageNoTitle }</file>`
			);
		} );

		const writeNunitoDesign = () =>
			writeFile(
				path.join( tempSiteRoot, 'DESIGN.md' ),
				'---\ncolors:\n  primary: "#e2231a"\ntypography:\n  body:\n    fontFamily: "Nunito, sans-serif"\n    fontWeight: 400\n  headline:\n    fontFamily: "Nunito, sans-serif"\n    fontWeight: 700\n---\n'
			);

		it( 'fills theme.json from DESIGN.md and downloads its fonts into the theme', async () => {
			await writeNunitoDesign();
			const face = ( subset: string, weight: number, file: string ) =>
				`/* ${ subset } */\n@font-face {\n  font-family: 'Nunito';\n  font-style: normal;\n  font-weight: ${ weight };\n  src: url(https://fonts.gstatic.com/${ file }.woff2) format('woff2');\n  unicode-range: U+${ subset };\n}\n`;
			const fetchMock = vi.fn( async ( url: string ) =>
				url.startsWith( 'https://fonts.googleapis.com/' )
					? new Response(
							[ 400, 700 ]
								.flatMap( ( weight ) => [
									face( 'latin-ext', weight, 'ext' ),
									face( 'latin', weight, 'latin' ),
								] )
								.join( '' )
					  )
					: new Response( new Uint8Array( [ 1, 2, 3 ] ) )
			);
			vi.stubGlobal( 'fetch', fetchMock );

			const result = await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
				activate: false,
			} as never );

			const themeDir = path.join( tempSiteRoot, 'wp-content', 'themes', 'acme-studio' );
			const themeJson = JSON.parse( await readFile( path.join( themeDir, 'theme.json' ), 'utf8' ) );
			expect( themeJson.settings.color.palette ).toEqual( [
				{ slug: 'primary', color: '#e2231a', name: 'Primary' },
			] );
			expect( themeJson.settings.layout ).toEqual( { contentSize: '1000px', wideSize: '1280px' } );
			expect( fetchMock ).toHaveBeenCalledWith(
				'https://fonts.googleapis.com/css2?family=Nunito:wght@400;700&display=swap',
				expect.anything()
			);
			expect( themeJson.settings.typography.fontFamilies[ 0 ].fontFace ).toEqual(
				[ 'latin-ext', 'latin' ].map( ( subset ) => ( {
					fontFamily: 'Nunito',
					fontStyle: 'normal',
					fontWeight: '400 700',
					src: [ `file:./assets/fonts/nunito/nunito-400-700-${ subset }.woff2` ],
					unicodeRange: `U+${ subset }`,
				} ) )
			);
			await expect(
				readFile( path.join( themeDir, 'assets/fonts/nunito/nunito-400-700-latin.woff2' ) )
			).resolves.toEqual( Buffer.from( [ 1, 2, 3 ] ) );
			expect( getTextContent( result ) ).toContain(
				'theme.json carries the DESIGN.md tokens under the same names (1 color, 1 font family, 2 text styles, 0 spacing steps), with its fonts downloaded to assets/fonts and declared as fontFace.'
			);
		} );

		it( 'keeps every numbered slice of a font and leaves the list out of its reply', async () => {
			await writeNunitoDesign();
			const slices = Array.from( { length: 30 }, ( _, index ) => index );
			vi.stubGlobal(
				'fetch',
				vi.fn( async ( url: string ) =>
					url.startsWith( 'https://fonts.googleapis.com/' )
						? new Response(
								slices
									.map(
										( slice ) =>
											`@font-face {\n  font-family: 'Nunito';\n  font-weight: 400;\n  src: url(https://fonts.gstatic.com/nunito.${ slice }.woff2) format('woff2');\n  unicode-range: U+${ slice };\n}\n`
									)
									.join( '' )
						  )
						: new Response( new Uint8Array( [ Number( url.match( /(\d+)\.woff2$/ )?.[ 1 ] ) ] ) )
				)
			);

			const result = await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
				activate: false,
			} as never );

			const themeDir = path.join( tempSiteRoot, 'wp-content', 'themes', 'acme-studio' );
			const themeJson = JSON.parse( await readFile( path.join( themeDir, 'theme.json' ), 'utf8' ) );
			const files = await Promise.all(
				themeJson.settings.typography.fontFamilies[ 0 ].fontFace.map( ( face: { src: string[] } ) =>
					readFile( path.join( themeDir, face.src[ 0 ].replace( 'file:./', '' ) ) )
				)
			);
			expect( files.map( ( file ) => file[ 0 ] ) ).toEqual( slices );
			expect( getTextContent( result ) ).toContain( '(30 font files, left out here)' );
			expect( getTextContent( result ) ).not.toContain( 'unicodeRange' );
		} );

		it( 'honors an explicit slug argument over the derived one', async () => {
			await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
				slug: 'custom-slug',
			} as never );

			await expect(
				stat( path.join( tempSiteRoot, 'wp-content', 'themes', 'custom-slug' ) )
			).resolves.toBeDefined();
			await expect(
				stat( path.join( tempSiteRoot, 'wp-content', 'themes', 'acme-studio' ) )
			).rejects.toThrow();
		} );

		it( 'treats an empty parentTheme as no parent and scaffolds a blank theme', async () => {
			const result = await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
				parentTheme: '',
			} as never );

			expect( getTextContent( result ) ).not.toMatch( /Child theme/ );
			await expect(
				stat(
					path.join(
						tempSiteRoot,
						'wp-content',
						'themes',
						'acme-studio',
						'templates',
						'index.html'
					)
				)
			).resolves.toBeDefined();
		} );

		it( 'fails when the target theme directory already exists', async () => {
			await mkdir( path.join( tempSiteRoot, 'wp-content', 'themes', 'acme-studio' ), {
				recursive: true,
			} );
			await writeFile(
				path.join( tempSiteRoot, 'wp-content', 'themes', 'acme-studio', 'sentinel.txt' ),
				'preexisting'
			);

			await expect(
				getTool( 'scaffold_theme' ).rawHandler( {
					nameOrPath: scaffoldSite.name,
					name: 'Acme Studio',
				} as never )
			).rejects.toThrow( /already exists/ );

			// Pre-existing file is untouched.
			const sentinel = await readFile(
				path.join( tempSiteRoot, 'wp-content', 'themes', 'acme-studio', 'sentinel.txt' ),
				'utf8'
			);
			expect( sentinel ).toBe( 'preexisting' );
		} );

		it( 'fails when wp-content/themes is missing from the site', async () => {
			await rm( path.join( tempSiteRoot, 'wp-content' ), { recursive: true, force: true } );

			await expect(
				getTool( 'scaffold_theme' ).rawHandler( {
					nameOrPath: scaffoldSite.name,
					name: 'Acme Studio',
				} as never )
			).rejects.toThrow( /wp-content\/themes directory not found/ );
		} );

		it( 'rejects invalid explicit slugs', async () => {
			await expect(
				getTool( 'scaffold_theme' ).rawHandler( {
					nameOrPath: scaffoldSite.name,
					name: 'Acme Studio',
					slug: 'Not Valid!',
				} as never )
			).rejects.toThrow( /slug must contain only/ );
		} );

		it( 'rejects empty theme names', async () => {
			await expect(
				getTool( 'scaffold_theme' ).rawHandler( {
					nameOrPath: scaffoldSite.name,
					name: '   ',
				} as never )
			).rejects.toThrow( /name must not be empty/ );
		} );

		it.each( [
			[ 'a comment end', "Acme */ exec('whoami'); /*" ],
			[ 'a PHP open tag', 'Acme <?php echo 1;' ],
			[ 'a PHP close tag', 'Acme ?> <b>' ],
			[ 'a newline', 'Acme\nTemplate: twentytwentyfive' ],
			[ 'a carriage return', 'Acme\rVersion: 9' ],
			[ 'a control character', 'Acme\u0000' ],
			[ 'more than 100 characters', 'A'.repeat( 101 ) ],
		] )( 'rejects a theme name with %s and writes nothing', async ( _, name ) => {
			await mkdir( path.join( tempSiteRoot, 'wp-content', 'themes', 'ollie' ) );
			await writeFile(
				path.join( tempSiteRoot, 'wp-content', 'themes', 'ollie', 'style.css' ),
				'/*\nTheme Name: Ollie\n*/\n'
			);
			for ( const parentTheme of [ undefined, 'ollie' ] ) {
				await expect(
					getTool( 'scaffold_theme' ).rawHandler( {
						nameOrPath: scaffoldSite.name,
						name,
						slug: 'acme',
						parentTheme,
					} as never )
				).rejects.toThrow( /Theme name must/ );
				await expect(
					stat( path.join( tempSiteRoot, 'wp-content', 'themes', 'acme' ) )
				).rejects.toThrow();
			}
		} );

		it( 'accepts theme names with accents and punctuation', async () => {
			await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: "Café Zoë's — Studio (v2) / 2026",
				slug: 'cafe-zoe',
				activate: false,
			} as never );

			const styleCss = await readFile(
				path.join( tempSiteRoot, 'wp-content', 'themes', 'cafe-zoe', 'style.css' ),
				'utf8'
			);
			expect( styleCss ).toContain( "Theme Name: Café Zoë's — Studio (v2) / 2026\n" );
		} );

		it( 'activates the theme by default when the site is running', async () => {
			vi.mocked( host.sites.isRunning ).mockResolvedValue( true );
			vi.mocked( host.sites.wpCli ).mockResolvedValue( {
				exitCode: 0,
				stdout: "Success: Switched to 'Acme Studio' theme.",
				stderr: '',
			} );

			const result = await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
			} as never );

			expect( host.sites.wpCli ).toHaveBeenCalledWith(
				scaffoldSite,
				[ 'theme', 'activate', 'acme-studio' ],
				undefined
			);
			expect( getTextContent( result ) ).toContain(
				"Activated: Success: Switched to 'Acme Studio' theme."
			);
			expect( getTextContent( result ) ).not.toContain( 'Activation skipped' );
		} );

		it( 'skips activation when activate is false', async () => {
			vi.mocked( host.sites.isRunning ).mockResolvedValue( true );

			const result = await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
				activate: false,
			} as never );

			expect( host.sites.wpCli ).not.toHaveBeenCalled();
			expect( getTextContent( result ) ).toContain(
				'Activate with: wp theme activate acme-studio'
			);
		} );

		it( 'reports activation skipped when the site is not running', async () => {
			const result = await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
			} as never );

			expect( host.sites.wpCli ).not.toHaveBeenCalled();
			expect( getTextContent( result ) ).toContain( 'Activation skipped:' );
			expect( getTextContent( result ) ).toContain( 'Site is not running' );
			expect( getTextContent( result ) ).toContain(
				'Activate manually with: wp theme activate acme-studio'
			);
		} );

		it( 'reports activation failure when WP-CLI returns a non-zero exit code', async () => {
			vi.mocked( host.sites.isRunning ).mockResolvedValue( true );
			vi.mocked( host.sites.wpCli ).mockResolvedValue( {
				exitCode: 1,
				stdout: '',
				stderr: 'Error: stylesheet missing.',
			} );

			const result = await getTool( 'scaffold_theme' ).rawHandler( {
				nameOrPath: scaffoldSite.name,
				name: 'Acme Studio',
			} as never );

			expect( getTextContent( result ) ).toContain(
				'Activation skipped: WP-CLI exited with code 1'
			);
			expect( getTextContent( result ) ).toContain( 'Error: stylesheet missing.' );
		} );

		describe( 'child themes (parentTheme)', () => {
			async function installParentTheme( slug: string, styleCss?: string ) {
				const parentDir = path.join( tempSiteRoot, 'wp-content', 'themes', slug );
				await mkdir( parentDir, { recursive: true } );
				await writeFile(
					path.join( parentDir, 'style.css' ),
					styleCss ?? `/*\nTheme Name: ${ slug }\n*/\n`,
					'utf8'
				);
			}

			it( 'scaffolds a minimal child theme when parentTheme is given', async () => {
				await installParentTheme( 'ollie' );

				const result = await getTool( 'scaffold_theme' ).rawHandler( {
					nameOrPath: scaffoldSite.name,
					name: 'Ollie Child',
					parentTheme: 'ollie',
				} as never );

				const themeDir = path.join( tempSiteRoot, 'wp-content', 'themes', 'ollie-child' );

				const styleCss = await readFile( path.join( themeDir, 'style.css' ), 'utf8' );
				expect( styleCss ).toContain( 'Theme Name: Ollie Child' );
				expect( styleCss ).toContain( 'Template: ollie' );
				expect( styleCss ).toContain( 'scaffolded by Studio Code' );
				expect( styleCss ).not.toContain( '.wp-site-blocks' );

				const themeJson = JSON.parse(
					await readFile( path.join( themeDir, 'theme.json' ), 'utf8' )
				) as Record< string, unknown >;
				expect( themeJson.version ).toBe( 3 );
				expect( themeJson.settings ).toBeUndefined();

				const functionsPhp = await readFile( path.join( themeDir, 'functions.php' ), 'utf8' );
				expect( functionsPhp ).toContain(
					"'ollie-parent-style',\n\t\tget_template_directory_uri() . '/style.css'"
				);
				expect( functionsPhp ).toContain(
					"'ollie-child-style',\n\t\tget_stylesheet_directory_uri() . '/style.css',\n\t\tarray( 'ollie-parent-style' )"
				);
				expect( functionsPhp ).not.toContain( 'get_parent_theme_file_uri' );

				await expect( stat( path.join( themeDir, 'templates' ) ) ).rejects.toThrow();
				await expect( stat( path.join( themeDir, 'parts' ) ) ).rejects.toThrow();

				expect( getTextContent( result ) ).toContain(
					"Child theme 'Ollie Child' of 'ollie' scaffolded at wp-content/themes/ollie-child/."
				);
				expect( getTextContent( result ) ).toContain( "inherit from 'ollie'" );
			} );

			it( 'fails when the parent theme is not installed', async () => {
				await expect(
					getTool( 'scaffold_theme' ).rawHandler( {
						nameOrPath: scaffoldSite.name,
						name: 'Ollie Child',
						parentTheme: 'ollie',
					} as never )
				).rejects.toThrow( /Parent theme 'ollie' is not installed/ );
			} );

			it( 'fails when the parent is itself a child theme', async () => {
				await installParentTheme(
					'ollie-child',
					'/*\nTheme Name: Ollie Child\nTemplate: ollie\n*/\n'
				);

				await expect(
					getTool( 'scaffold_theme' ).rawHandler( {
						nameOrPath: scaffoldSite.name,
						name: 'Grandchild',
						parentTheme: 'ollie-child',
					} as never )
				).rejects.toThrow( /grandchild themes.*parentTheme: 'ollie'/ );
			} );

			it( 'fails when parentTheme equals the child slug', async () => {
				await installParentTheme( 'ollie' );

				await expect(
					getTool( 'scaffold_theme' ).rawHandler( {
						nameOrPath: scaffoldSite.name,
						name: 'Ollie',
						slug: 'ollie',
						parentTheme: 'ollie',
					} as never )
				).rejects.toThrow( /must be different from the child theme slug/ );
			} );

			it( 'rejects invalid parent theme slugs', async () => {
				await expect(
					getTool( 'scaffold_theme' ).rawHandler( {
						nameOrPath: scaffoldSite.name,
						name: 'Ollie Child',
						parentTheme: 'Not Valid!',
					} as never )
				).rejects.toThrow( /Parent theme slug must contain only/ );
			} );
		} );
	} );
} );
