import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bindTool } from '@studio/agent/core/tools/define-tool';
import { createWpCliTool } from '@studio/agent/core/tools/wp-cli';
import {
	evalPostId,
	evalWritesPostContent,
	postContentReadIds,
	postContentWriteIds,
	wpcomContentTarget,
	wpcomRawContent,
} from '@studio/agent/core/tools/live-post-content';
import { validateBlocks } from '@studio/agent/core/block-validator';
import { createFakeHost, fakeSite } from '../../tests/fake-host';
import type { StudioAgentHost } from '@studio/agent/core/host';

vi.mock( '@studio/agent/core/block-validator', () => ( {
	serializeBlocks: vi.fn(),
	validateBlocks: vi.fn(),
} ) );

describe( 'post content command parsing', () => {
	it( 'treats a post update with content or a file as a content write', () => {
		expect( postContentWriteIds( [ 'post', 'update', '12', '--post_content=Hello' ] ) ).toEqual( [
			'12',
		] );
		expect( postContentWriteIds( [ 'post', 'update', '12', 'tmp/page-about.html' ] ) ).toEqual( [
			'12',
		] );
		expect( postContentWriteIds( [ 'post', 'update', '12', '--post_title=About' ] ) ).toEqual( [] );
		expect( postContentReadIds( [ 'post', 'get', '12', '--field=post_content' ] ) ).toEqual( [
			'12',
		] );
	} );

	it( 'identifies the post being updated, ignoring unrelated reads', () => {
		const write = [
			'eval',
			'$content = file_get_contents(ABSPATH . "tmp/page-about.html"); wp_update_post(["ID" => 12, "post_content" => $content]);',
		];
		const read = [
			'eval',
			'$c = get_post_field("post_content", 12, "raw"); file_put_contents(ABSPATH . "tmp/page-about.html", $c);',
		];

		expect( evalWritesPostContent( write ) ).toBe( true );
		expect( evalPostId( write ) ).toBe( '12' );
		expect( evalWritesPostContent( read ) ).toBe( false );
		expect(
			evalPostId( [ 'eval', read[ 1 ] + write[ 1 ].replace( '=> 12', '=> $id' ) ] )
		).toBeUndefined();
	} );

	it( 'reads WordPress.com raw content from REST shapes', () => {
		expect( wpcomContentTarget( '/pages/4' ) ).toEqual( { key: '/pages/4', id: '4' } );
		expect( wpcomRawContent( { content: { raw: 'live', rendered: '<p>live</p>' } } ) ).toBe(
			'live'
		);
	} );
} );

describe( 'wp_cli live content guard', () => {
	let host: StudioAgentHost;
	let liveContent: string;
	const placeholder =
		'<!-- wp:heading --><h2>Old Heading</h2><!-- /wp:heading --><!-- wp:image --><img src="https://example.com/placeholder-image.jpg"/><!-- /wp:image -->';
	const edited =
		'<!-- wp:heading --><h2>Old Heading</h2><!-- /wp:heading --><!-- wp:image --><img src="https://example.com/user-real-photo.jpg"/><!-- /wp:image -->';

	let scratch: string;
	let wpCli: ReturnType< typeof newTool >;
	const newTool = () => bindTool( createWpCliTool(), host );

	beforeEach( () => {
		liveContent = placeholder;
		host = createFakeHost();
		wpCli = newTool();
		scratch = placeholder;
		vi.mocked( validateBlocks ).mockResolvedValue( {
			totalBlocks: 1,
			validBlocks: 1,
			invalidBlocks: 0,
			results: [],
		} );
		host.sites.wpCli = async ( _site, args ) => {
			if ( args[ 0 ] === 'post' && args[ 1 ] === 'get' && args[ 2 ] === '12' ) {
				if ( args.includes( '--format=json' ) )
					return {
						exitCode: 0,
						stdout: JSON.stringify( { post_content: liveContent } ),
						stderr: '',
					};
				if ( args.includes( '--field=post_title' ) )
					return { exitCode: 0, stdout: 'About', stderr: '' };
				return { exitCode: 0, stdout: `${ liveContent }\n`, stderr: '' };
			}
			if ( args[ 0 ] === 'post' && args[ 1 ] === 'create' ) {
				liveContent = '';
				return { exitCode: 0, stdout: '12\n', stderr: '' };
			}
			if ( args[ 0 ] === 'post' && args[ 1 ] === 'update' && args[ 2 ] === '12' ) {
				const contentArg = args.find( ( arg ) => arg.startsWith( '--post_content=' ) );
				if ( contentArg ) {
					liveContent = contentArg.slice( '--post_content='.length );
				} else if ( args[ 3 ] === 'tmp/page-about.html' ) {
					liveContent = scratch;
				}
				return { exitCode: 0, stdout: 'Success: Updated post 12.\n', stderr: '' };
			}
			if ( args[ 0 ] === 'eval' ) {
				return { exitCode: 0, stdout: 'hydrated 10 bytes', stderr: '' };
			}
			return { exitCode: 0, stdout: '', stderr: '' };
		};
	} );

	const run = ( command: string, tool = wpCli ) =>
		tool.rawHandler( { nameOrPath: fakeSite.name, command } );
	it( 'does not grant another chat access to the first chat’s read', async () => {
		await run( 'post get 12 --format=json' );
		await expect( run( 'post update 12 tmp/page-about.html', newTool() ) ).rejects.toThrow(
			/must be read/
		);
		await run( 'post update 12 --post_content=Updated' );
		expect( liveContent ).toBe( 'Updated' );
	} );
	it( 'keeps multisite reads and preflight checks on the requested blog', async () => {
		const calls = vi.spyOn( host.sites, 'wpCli' );
		await run( 'post get 12 --field=post_content --url=first.example' );
		await expect(
			run( 'post update 12 --url=other.example --post_content=Updated' )
		).rejects.toThrow( /must be read/ );
		await run( 'post update 12 --url=first.example --post_content=Updated' );
		expect( calls.mock.calls.at( -2 )?.[ 1 ] ).toEqual( [
			'post',
			'get',
			'12',
			'--field=post_content',
			'--url=first.example',
		] );
	} );
	it( 'does not let a title lookup authorize an overwrite or hide an editor save', async () => {
		await run( 'post get 12 --field=post_title' );
		await expect( run( '--quiet post update 12 --post_content=' ) ).rejects.toThrow(
			/must be read/
		);
		await run( 'post get 12 --field=post_content' );
		liveContent = edited;
		await run( 'post get 12 --field=post_title' );
		await expect( run( 'post update 12 tmp/page-about.html' ) ).rejects.toThrow( /changed since/ );
		expect( liveContent ).toBe( edited );
	} );
	it( 'allows new posts but checks updates through eval', async () => {
		await run( `eval 'wp_insert_post(["post_content" => "New"]);'` );
		await expect(
			run( `eval 'wp_update_post(wp_slash(["ID" => 12, "post_content" => "Changed"]));'` )
		).rejects.toThrow( /must be read/ );
	} );
	it( 'lets eval edit the current content of several posts, but not save a file over them', async () => {
		await run(
			`eval 'foreach ([12,13] as $id) { $c = get_post($id)->post_content; wp_update_post(["ID" => $id, "post_content" => $c . "<p>New</p>"]); }'`
		);
		await expect(
			run(
				`eval 'foreach ([12,13] as $id) { wp_update_post(["ID" => $id, "post_content" => file_get_contents("tmp/$id.html")]); }'`
			)
		).rejects.toThrow( /needs a numeric post ID/ );
	} );
	it( 'lets the agent save again after its own save, until the user edits the page', async () => {
		await run( 'post get 12 --field=post_content' );
		await run( 'post update 12 --post_content=First' );
		await run( 'post update 12 --post_content=Second' );
		expect( liveContent ).toBe( 'Second' );
		liveContent = edited;
		await expect( run( 'post update 12 --post_content=Third' ) ).rejects.toThrow( /changed since/ );
		expect( liveContent ).toBe( edited );
	} );
	it( 'remembers the content a file saved', async () => {
		const folder = fs.mkdtempSync( path.join( os.tmpdir(), 'live-post-content-' ) );
		host.sites.resolve = async () => ( { ...fakeSite, path: folder } );
		fs.mkdirSync( path.join( folder, 'tmp' ) );
		const save = async ( content: string ) => {
			scratch = content;
			fs.writeFileSync( path.join( folder, 'tmp/page-about.html' ), content );
			await run( 'post update 12 tmp/page-about.html' );
		};
		try {
			await run( 'post get 12 --field=post_content' );
			await save( 'First' );
			await save( 'Second' );
			expect( liveContent ).toBe( 'Second' );
			liveContent = edited;
			await expect( save( 'Third' ) ).rejects.toThrow( /changed since/ );
		} finally {
			fs.rmSync( folder, { recursive: true } );
		}
	} );
	it( 'refuses to overwrite an existing post from a stale copy that was never read', async () => {
		await expect(
			wpCli.rawHandler( {
				nameOrPath: fakeSite.name,
				command: 'post update 12 --post_content=stale placeholder copy',
			} )
		).rejects.toThrow( /live content must be read before it is overwritten/ );
		expect( liveContent ).toBe( placeholder );
	} );

	it( 'keeps a manual editor image change when the heading is edited from the live content', async () => {
		const folder = fs.mkdtempSync( path.join( os.tmpdir(), 'live-post-content-' ) );
		host.sites.resolve = async () => ( { ...fakeSite, path: folder } );
		fs.mkdirSync( path.join( folder, 'tmp' ) );
		try {
			await wpCli.rawHandler( {
				nameOrPath: fakeSite.name,
				command: 'post get 12 --field=post_content',
			} );

			liveContent = edited;

			await expect(
				wpCli.rawHandler( {
					nameOrPath: fakeSite.name,
					command: `post update 12 --post_content=${ placeholder.replace(
						'Old Heading',
						'New Heading'
					) }`,
				} )
			).rejects.toThrow( /live content changed since it was last read/ );
			expect( liveContent ).toBe( edited );

			await wpCli.rawHandler( {
				nameOrPath: fakeSite.name,
				command: 'post get 12 --field=post_content',
			} );
			scratch = liveContent.replace( 'Old Heading', 'New Heading' );
			fs.writeFileSync( path.join( folder, 'tmp/page-about.html' ), scratch );
			await wpCli.rawHandler( {
				nameOrPath: fakeSite.name,
				command: 'post update 12 tmp/page-about.html',
			} );
		} finally {
			fs.rmSync( folder, { recursive: true } );
		}

		expect( liveContent ).toContain( 'New Heading' );
		expect( liveContent ).toContain( 'user-real-photo.jpg' );
		expect( liveContent ).not.toContain( 'placeholder-image.jpg' );
	} );

	it( 'lets a newly created empty page receive its first content write', async () => {
		scratch = edited;
		const folder = fs.mkdtempSync( path.join( os.tmpdir(), 'live-post-content-' ) );
		host.sites.resolve = async () => ( { ...fakeSite, path: folder } );
		fs.mkdirSync( path.join( folder, 'tmp' ) );
		fs.writeFileSync( path.join( folder, 'tmp/page-about.html' ), scratch );
		try {
			await wpCli.rawHandler( {
				nameOrPath: fakeSite.name,
				command: 'post create --post_content="" --porcelain',
			} );

			await wpCli.rawHandler( {
				nameOrPath: fakeSite.name,
				command: 'post update 12 tmp/page-about.html',
			} );
		} finally {
			fs.rmSync( folder, { recursive: true } );
		}

		expect( liveContent ).toContain( 'user-real-photo.jpg' );
	} );

	it( 'still allows a title-only update without reading post content', async () => {
		await wpCli.rawHandler( {
			nameOrPath: fakeSite.name,
			command: 'post update 12 --post_title=About',
		} );
		expect( liveContent ).toBe( placeholder );
	} );
} );
