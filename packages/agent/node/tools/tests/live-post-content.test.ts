import { bindTool } from '@studio/agent/core/tools/define-tool';
import { createWpCliTool } from '@studio/agent/core/tools/wp-cli';
import {
	evalPostId,
	evalReadsPostContent,
	evalWritesPostContent,
	postContentReadIds,
	postContentWriteIds,
	wpcomContentTarget,
	wpcomRawContent,
} from '@studio/agent/core/tools/live-post-content';
import { createFakeHost, fakeSite } from '../../tests/fake-host';
import type { StudioAgentHost } from '@studio/agent/core/host';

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

	it( 'detects eval reads and writes of post content', () => {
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
		expect( evalReadsPostContent( read ) ).toBe( true );
		expect( evalPostId( read ) ).toBe( '12' );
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

	const wpCli = () => bindTool( createWpCliTool(), host );

	beforeEach( () => {
		liveContent = placeholder;
		host = createFakeHost();
		host.sites.wpCli = async ( _site, args ) => {
			if ( args[ 0 ] === 'post' && args[ 1 ] === 'get' && args[ 2 ] === '12' ) {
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
					liveContent = edited.replace( 'Old Heading', 'New Heading' );
				}
				return { exitCode: 0, stdout: 'Success: Updated post 12.\n', stderr: '' };
			}
			if ( args[ 0 ] === 'eval' ) {
				return { exitCode: 0, stdout: 'hydrated 10 bytes', stderr: '' };
			}
			return { exitCode: 0, stdout: '', stderr: '' };
		};
	} );

	it( 'refuses to overwrite an existing post from a stale copy that was never read', async () => {
		await expect(
			wpCli().rawHandler( {
				nameOrPath: fakeSite.name,
				command: 'post update 12 --post_content=stale placeholder copy',
			} as never )
		).rejects.toThrow( /live content must be read before it is overwritten/ );
		expect( liveContent ).toBe( placeholder );
	} );

	it( 'keeps a manual editor image change when the heading is edited from the live content', async () => {
		await wpCli().rawHandler( {
			nameOrPath: fakeSite.name,
			command: 'post get 12 --field=post_content',
		} as never );

		liveContent = edited;

		await expect(
			wpCli().rawHandler( {
				nameOrPath: fakeSite.name,
				command: `post update 12 --post_content=${ placeholder.replace(
					'Old Heading',
					'New Heading'
				) }`,
			} as never )
		).rejects.toThrow( /live content changed since it was last read/ );
		expect( liveContent ).toBe( edited );

		await wpCli().rawHandler( {
			nameOrPath: fakeSite.name,
			command: 'post get 12 --field=post_content',
		} as never );
		await wpCli().rawHandler( {
			nameOrPath: fakeSite.name,
			command: 'post update 12 tmp/page-about.html',
		} as never );

		expect( liveContent ).toContain( 'New Heading' );
		expect( liveContent ).toContain( 'user-real-photo.jpg' );
		expect( liveContent ).not.toContain( 'placeholder-image.jpg' );
	} );

	it( 'lets a newly created empty page receive its first content write', async () => {
		await wpCli().rawHandler( {
			nameOrPath: fakeSite.name,
			command: 'post create --post_content="" --porcelain',
		} as never );

		await wpCli().rawHandler( {
			nameOrPath: fakeSite.name,
			command: 'post update 12 tmp/page-about.html',
		} as never );

		expect( liveContent ).toContain( 'user-real-photo.jpg' );
	} );

	it( 'still allows a title-only update without reading post content', async () => {
		await wpCli().rawHandler( {
			nameOrPath: fakeSite.name,
			command: 'post update 12 --post_title=About',
		} as never );
		expect( liveContent ).toBe( placeholder );
	} );
} );
