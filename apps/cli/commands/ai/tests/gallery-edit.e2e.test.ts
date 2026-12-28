/**
 * @vitest-environment node
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { importChatMedia, saveGalleryEdit, type StudioAgentHost } from '@studio/agent/node';
import {
	appendStudioEntry,
	createAiSession,
	loadAiSession,
} from '@studio/agent/node/sessions/store';
import { pendingGalleryChange } from '@studio/agent/protocol/gallery-edit';
import { expect, it, vi } from 'vitest';
import {
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	runCli,
	setupCliEnv,
} from '../../site/tests/helpers/cli-e2e';

it.skipIf( ! cliE2ePrerequisitesMet() )(
	'updates image references on a WordPress site and restores only those changes from chat',
	{ tags: [ 'e2e' ], timeout: 180_000 },
	async () => {
		const env = setupCliEnv();
		const folder = path.join( env.sitesDir, 'gallery-edit' );
		const wp = async ( ...args: string[] ) => {
			const result = await runCli( [ 'wp', '--path', folder, ...args ], env );
			expect( result.code, result.stderr ).toBe( 0 );
			return result.stdout.trim();
		};
		const host = {
			sites: {
				resolve: async () => ( { path: folder } ),
				wpCli: async ( _site: unknown, args: string[] ) => ( {
					exitCode: 0,
					stderr: '',
					stdout: await wp( ...args ),
				} ),
			},
			ui: { reloadPreview: vi.fn() },
		} as unknown as StudioAgentHost;
		const original = Buffer.from(
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQImWP4z8AAAAMBAQAY3YN1AAAAAElFTkSuQmCC',
			'base64'
		);
		const edited = {
			name: 'rose-edited.png',
			bytes: Buffer.from(
				'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
				'base64'
			),
		};

		try {
			const created = await runCli(
				[
					'create',
					'--path',
					folder,
					'--name',
					'Gallery',
					'--no-start',
					'--skip-browser',
					'--skip-log-details',
				],
				env
			);
			expect( created.code, created.stderr ).toBe( 0 );
			const [ site ] = JSON.parse( ( await runCli( [ 'list', '--format=json' ], env ) ).stdout );
			const native = path.join( env.root, 'rose.png' );
			await writeFile( native, original );
			const existing = await wp( 'media', 'import', native, '--porcelain' );
			const [ source, target ] = await importChatMedia( { host }, folder, [
				{ name: 'rose.png', bytes: original },
				edited,
			] );
			if ( 'error' in source || 'error' in target ) throw new Error( 'Missing test image' );
			expect( String( source.id ) ).toBe( existing );
			const save = () => saveGalleryEdit( { host }, folder, edited, original );
			expect( await save() ).toEqual( { count: 0 } );

			const page = async ( html: string, type = 'page' ) =>
				wp(
					'post',
					'create',
					'--post_type=' + type,
					'--post_status=publish',
					'--post_title=' + ( type === 'page' ? 'Gallery' : 'Lookbook' ),
					'--post_content=' + html,
					'--porcelain'
				);
			const content = ( id: string ) => wp( 'post', 'get', id, '--field=post_content' );
			const block = ( { id, url }: typeof source ) =>
				`<!-- wp:image {"id":${ id }} --><figure><img src="${ url }" class="wp-image-${ id }"/></figure><!-- /wp:image -->`;
			const unrelated = `<!-- wp:query {"id":${ source.id }} /--><p>${ source.id }</p><img src="${ source.url }.backup"/>`;
			const first = await page( block( source ).repeat( 2 ) + unrelated + block( target ) );
			const second = await page(
				`<!-- wp:cover {"url":"${ source.url }","id":${ source.id }} /-->`,
				'post'
			);
			await wp( 'post', 'meta', 'update', second, '_thumbnail_id', String( source.id ) );
			const thumbnail = () => wp( 'post', 'meta', 'get', second, '_thumbnail_id' );

			await wp( 'option', 'update', 'site_icon', String( source.id ) );
			await wp( 'theme', 'mod', 'set', 'custom_logo', String( source.id ) );
			const result = await save();
			if ( result === 'import-failed' || ! result.destinations )
				throw new Error( 'Missing change' );
			expect( result.count ).toBe( 4 );
			const logo = result.destinations.find( ( d ) => d.kind === 'logo' )!;
			const icon = result.destinations.find( ( d ) => d.kind === 'icon' )!;
			const branding = () =>
				wp( 'eval', 'echo get_theme_mod( "custom_logo" ) . ":" . get_option( "site_icon" );' );
			expect( await branding() ).toBe( target.id + ':' + target.id );
			const gallery = result.destinations.find( ( d ) => d.kind === 'page' )!;
			const lookbook = result.destinations.find( ( d ) => d.kind === 'post' )!;
			expect( gallery ).toMatchObject( {
				title: 'Gallery',
				url: await wp( 'post', 'url', first ),
			} );
			expect( lookbook ).toMatchObject( {
				title: 'Lookbook',
				url: await wp( 'post', 'url', second ),
			} );
			expect( gallery.id ).not.toBe( lookbook.id );
			expect( JSON.stringify( result ) ).not.toContain( 'wp:query' );
			expect( host.ui!.reloadPreview ).toHaveBeenCalledOnce();
			expect( await content( first ) ).toBe(
				block( target ).repeat( 2 ) + unrelated + block( target )
			);
			expect( await content( second ) ).toContain( target.url );
			expect( await thumbnail() ).toBe( String( target.id ) );
			expect( await wp( 'post', 'list', '--post_type=attachment', '--format=count' ) ).toBe( '2' );

			const root = path.join( env.root, 'Studio', 'sessions' );
			const session = await createAiSession( root, { site } );
			await appendStudioEntry( root, session.id, 'studio.turn_closed', {
				status: 'success',
				galleryUpdate: { ...result, siteId: site.id },
			} );
			const undo = ( id: string ) =>
				runCli( [ 'code', 'sessions', '_undo-image', session.id, id ], env );
			const pending = async ( id: string ) =>
				pendingGalleryChange( ( await loadAiSession( root, session.id ) ).entries, id );
			const current = await content( second );
			await wp( 'post', 'update', second, '--post_content=Newer work' );
			await undo( lookbook.id );
			expect( await pending( lookbook.id ) ).toBeDefined();
			expect( await content( first ) ).toBe(
				block( target ).repeat( 2 ) + unrelated + block( target )
			);
			const restored = await undo( gallery.id );
			expect( restored.code, restored.stderr ).toBe( 0 );
			expect( await pending( gallery.id ) ).toBeUndefined();
			expect( await pending( lookbook.id ) ).toBeDefined();
			expect( await content( first ) ).toBe(
				block( source ).repeat( 2 ) + unrelated + block( target )
			);
			expect( await content( second ) ).toBe( 'Newer work' );
			expect( await thumbnail() ).toBe( String( target.id ) );
			await wp( 'post', 'update', second, '--post_content=' + current );
			const last = await undo( lookbook.id );
			expect( last.code, last.stderr ).toBe( 0 );
			expect( await pending( lookbook.id ) ).toBeUndefined();
			expect( await content( second ) ).toContain( source.url );
			expect( await thumbnail() ).toBe( String( source.id ) );
			expect( await branding() ).toBe( target.id + ':' + target.id );
			await undo( logo.id );
			expect( await branding() ).toBe( source.id + ':' + target.id );
			await undo( icon.id );
			expect( await branding() ).toBe( source.id + ':' + source.id );
		} finally {
			await cleanupCliEnv( env );
		}
	}
);
