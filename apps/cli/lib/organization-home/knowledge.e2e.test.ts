import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import type { KnowledgeRequest } from '@studio/common/sites/knowledge';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import yargs from 'yargs';
import { registerKnowledgeCommand } from 'cli/commands/ai/organization';
import { getPhpBinaryPath } from 'cli/lib/dependency-management/paths';
import { ensurePhpBinaryAvailable } from 'cli/lib/dependency-management/php-binary';
import { Logger } from 'cli/logger';
import { getHomeKnowledge, PLUGINS } from './index';
import { HOME_HEADER, HOME_MU_PLUGIN } from './php';

vi.mock( 'cli/lib/daemon-client', () => ( {
	disconnectFromDaemon: vi.fn(),
	isProcessRunning: vi.fn().mockResolvedValue( true ),
} ) );

// Only the WordPress and ability boundary is faked. Every request runs the actual home PHP,
// and the fixture gives all edits the same modified date to exercise same-second conflicts.
const FIXTURE = String.raw`<?php
namespace AgentsAPI\AI {
	class WP_Agent_Execution_Principal {
		static function user_session( $user, $bot ) { return $bot; }
	}
}
namespace {
	define( 'ABSPATH', __DIR__ . '/wordpress/' );
	function add_action() {}
	function add_filter( $name, $fn ) { $GLOBALS['filters'][$name] = $fn; }
	function get_users() { return array( 1 ); }
	function wp_set_current_user( $id ) { $GLOBALS['user'] = $id; }
	function get_current_user_id() { return $GLOBALS['user']; }
	function wp_json_encode( $value ) { return json_encode( $value ); }
	function __( $value ) { return $value; }
	function is_wp_error() { return false; }
	class WP_Agents_Registry {
		static function get_instance() { return new self(); }
		function is_registered() { return false; }
		function register( $id, $data ) { $GLOBALS['bots'][$id] = $data; }
	}
	function wp_strip_all_tags( $value ) { return strip_tags( $value ); }
	function wp_slash( $value ) { return addslashes( $value ); }
	function get_post( $id ) {
		$page = $GLOBALS['pages'][$id];
		return (object) array( 'ID' => $id, 'post_title' => $page['title'], 'post_parent' => $page['parent'], 'post_content' => $page['content'] );
	}
	function get_posts() {
		$posts = array_map( 'get_post', array_keys( $GLOBALS['pages'] ) );
		usort( $posts, static fn( $a, $b ) => strcasecmp( $a->post_title, $b->post_title ) );
		return $posts;
	}
	function wp_get_ability( $name ) {
		return new class( $name ) {
			function __construct( private $name ) {}
			function execute( $input ) {
				global $pages, $next_id, $filters, $bots;
				if ( ! get_current_user_id() ) throw new \Exception( 'Not signed in' );
				$principal = isset( $filters['agents_api_execution_principal'] ) ? $filters['agents_api_execution_principal']() : null;
				$id = (int) ( $input['slug'] ?? 0 );
				$page = $pages[$id] ?? null;
				if ( $id && ( ! $page || ! is_string( $input['slug'] ) ) ) return array( 'success' => false );
				switch ( $this->name ) {
					case 'datamachine/list-agents': return array( 'agents' => array() );
					case 'intelligence/wiki-read':
						return array( 'success' => true, 'article' => $page );
					case 'intelligence/wiki-search':
						return array( 'success' => true, 'results' => array_values( array_filter( $pages, static fn( $item ) => false !== stripos( $item['title'], $input['query'] ) ) ) );
					case 'intelligence/wiki-create':
						$id = $next_id++;
						// Fall through to the shared write path.
					case 'intelligence/wiki-move':
					case 'intelligence/wiki-update':
					case 'intelligence/wiki-patch':
						$inside = $input['parent'] ?? (string) ( $page['parent'] ?? 0 );
						if ( ! is_string( $inside ) || ( (int) $inside && ! isset( $pages[$inside] ) ) ) throw new \Exception( 'Bad destination' );
						$content = $input['content'] ?? wp_slash( $page['content'] ?? '' );
						if ( isset( $input['find'] ) ) $content = str_replace( $input['find'], $input['replace'], $page['content'] );
						$original = array( 'post_content' => $content );
						$data = array( 'post_type' => 'wiki', 'post_content' => strip_tags( $content ) );
						$data = $filters['wp_insert_post_data']( $data, $data, $original );
						$pages[$id] = array( 'id' => $id, 'parent' => (int) $inside, 'title' => $input['title'] ?? $page['title'], 'content' => stripslashes( $data['post_content'] ), 'modified' => '2026-11-20 12:00:00', 'last_editor' => $principal ? array( 'bot' => $bots[$principal] ) : array( 'person' => array( 'id' => get_current_user_id() ) ) );
						return array( 'success' => true, 'article' => $pages[$id] );
					case 'intelligence/wiki-delete':
						if ( $principal || array_filter( $pages, static fn( $item ) => $item['parent'] === $id ) ) throw new \Exception( 'Page still has pages inside' );
						unset( $pages[$id] );
						return array( 'success' => true );
				}
				throw new \Exception( 'Unexpected ability: ' . $this->name );
			}
		};
	}
	require __DIR__ . '/home.php';
	$store = __DIR__ . '/pages.json';
	[ $pages, $next_id ] = is_file( $store ) ? json_decode( file_get_contents( $store ), true ) : array( array(), 1 );
	$result = studio_dispatch_knowledge( json_decode( stream_get_contents( STDIN ), true ) );
	file_put_contents( $store, json_encode( array( $pages, $next_id ) ) );
	echo json_encode( array( 'result' => $result ) );
}`;

let directory: string;
beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-knowledge-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
	vi.spyOn( Logger.prototype, 'reportResult' ).mockImplementation( () => {} );
	vi.spyOn( Logger.prototype, 'reportError' ).mockImplementation( ( error ) => {
		throw error;
	} );
} );
afterEach( async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	await fs.rm( directory, { recursive: true, force: true } );
} );

async function run( request: KnowledgeRequest ) {
	const input = path.join( directory, 'input.json' );
	await fs.writeFile( input, JSON.stringify( request ) );
	await registerKnowledgeCommand(
		yargs( [] ).option( 'path', { type: 'string', default: directory } )
	)
		.exitProcess( false )
		.fail( ( message, error ) => {
			throw error ?? new Error( message );
		} )
		.parseAsync( [ 'organization-knowledge', request.action, `--input-file=${ input }` ] );
	return vi.mocked( Logger.prototype.reportResult ).mock.lastCall?.[ 0 ];
}

it( 'lists nothing without setting up or reaching the home', async () => {
	const fetch = vi.fn();
	vi.stubGlobal( 'fetch', fetch );
	expect( await run( { action: 'list' } ) ).toEqual( { pages: [] } );
	expect( fetch ).not.toHaveBeenCalled();
	await expect( fs.stat( getOrganizationDirectory() ) ).rejects.toMatchObject( { code: 'ENOENT' } );
} );

it(
	'shares long Markdown with bots, refuses stale edits, attributes a fresh save to the user, and deletes',
	{ tags: [ 'e2e' ], timeout: 120_000 },
	async () => {
		await ensurePhpBinaryAvailable( DEFAULT_PHP_VERSION );
		const php = getPhpBinaryPath( DEFAULT_PHP_VERSION );
		const home = getOrganizationDirectory();
		await fs.mkdir( home, { recursive: true } );
		const setup = createHash( 'sha256' )
			.update( JSON.stringify( [ PLUGINS, HOME_MU_PLUGIN ] ) )
			.digest( 'hex' );
		await Promise.all( [
			fs.writeFile( path.join( home, 'ready.json' ), JSON.stringify( { setup } ) ),
			fs.writeFile(
				path.join( home, 'server.json' ),
				JSON.stringify( { port: 12345, secret: 'test' } )
			),
			fs.writeFile( path.join( home, 'bots.json' ), '[]' ),
			fs.writeFile( path.join( home, 'fixture.php' ), FIXTURE ),
			fs.writeFile( path.join( home, 'home.php' ), HOME_MU_PLUGIN ),
		] );
		vi.stubGlobal(
			'fetch',
			async ( _url: string, request: RequestInit ) =>
				new Response(
					execFileSync( php, [ '-n', path.join( home, 'fixture.php' ) ], {
						input: String( request.body ),
						encoding: 'utf8',
					} ),
					{ headers: { [ HOME_HEADER ]: '1' } }
				)
		);
		const markdown =
			'# Handbook\r\n\n<!-- wp:paragraph --><p>HTML</p><!-- /wp:paragraph -->\n' +
			'- Keep `C:\\notes` private.\n'.repeat( 6000 );
		const bot = getHomeKnowledge( { id: 'editor', name: 'Copy editor' } );
		await run( { action: 'add', title: 'Handbook', content: markdown } );
		expect( await run( { action: 'list' } ) ).toEqual( {
			pages: [ { id: 1, title: 'Handbook', parent: 0 } ],
		} );
		await expect( run( { action: 'add', title: 'handbook', content: 'Again' } ) ).rejects.toThrow(
			'already a page with that title'
		);
		expect( await bot.read( { page: 1 } ) ).toMatchObject( {
			content: markdown,
			changedBy: 'the user',
			changed: '2026-11-20 12:00:00',
		} );
		const read = async () => ( await run( { action: 'read', page: 1 } ) ) as { changed: string };
		const { changed } = await read();
		await bot.save( { page: 1, content: 'Bot edit' } );
		const current = await read();
		expect( current ).toMatchObject( { content: 'Bot edit', changedBy: 'Copy editor' } );
		const save = ( version: string ) =>
			run( {
				action: 'save',
				page: 1,
				changed: version,
				title: 'Handbook',
				content: 'Human edit',
			} );
		await expect( save( changed ) ).rejects.toThrow(
			'This page changed while you were editing it.'
		);
		expect( await read() ).toEqual( current );
		await save( current.changed );
		expect( await bot.read( { page: 1 } ) ).toMatchObject( {
			content: 'Human edit',
			changedBy: 'the user',
		} );
		await expect(
			bot.save( { page: 1, find: 'Human', content: '<b>Human</b>' } )
		).resolves.toMatchObject( { id: 1 } );
		const nested = await bot.save( { title: 'Handbook', inside: 1, content: 'Nested' } );
		const pricing = await bot.save( { title: 'Pricing', inside: nested.id, content: 'Pricing' } );
		await run( { action: 'add', title: 'Pricing', inside: 1, content: 'Other pricing' } );
		expect( await bot.read( {} ) ).toMatchObject( {
			pages: [
				{ id: 1, parent: 0 },
				{ id: nested.id, parent: 1 },
				{ id: pricing.id, parent: nested.id },
				{ title: 'Pricing', parent: 1 },
			],
		} );
		expect( await bot.read( { query: 'Pricing' } ) ).toMatchObject( {
			pages: expect.arrayContaining( [
				{
					id: pricing.id,
					title: 'Pricing',
					parent: nested.id,
					inside: 'Handbook › Handbook',
					excerpt: '',
				},
			] ),
		} );
		expect( await bot.read( { page: nested.id } ) ).toMatchObject( {
			inside: 'Handbook',
			children: [ { id: pricing.id, title: 'Pricing', parent: nested.id } ],
		} );
		await expect( run( { action: 'move', page: 1, inside: pricing.id } ) ).rejects.toThrow(
			'A page can’t move into itself'
		);
		await expect( bot.save( { page: pricing.id, inside: 1 } ) ).rejects.toThrow(
			'already a page with that title'
		);
		await expect( run( { action: 'delete', page: nested.id } ) ).rejects.toThrow(
			'Choose whether'
		);
		const before = await run( { action: 'list' } );
		await expect(
			run( { action: 'delete', page: nested.id, descendants: 'keep' } )
		).rejects.toThrow( 'same title' );
		expect( await run( { action: 'list' } ) ).toEqual( before );
		await bot.save( { page: pricing.id, inside: 0, title: 'Rates and pricing' } );
		expect( await bot.read( { page: pricing.id } ) ).toMatchObject( {
			inside: '',
			content: 'Pricing',
			changedBy: 'Copy editor',
		} );
		await run( { action: 'delete', page: 1, descendants: 'keep' } );
		expect( await run( { action: 'read', page: nested.id } ) ).toMatchObject( {
			parent: 0,
			content: 'Nested',
		} );
		await run( { action: 'move', page: pricing.id, inside: nested.id } );
		await bot.save( { title: 'Rates', inside: pricing.id, content: 'Rates' } );
		await run( { action: 'delete', page: nested.id, descendants: 'delete' } );
		const left = ( await run( { action: 'list' } ) ) as {
			pages: { id: number; title: string; parent: number }[];
		};
		expect( left.pages ).toEqual( [ { id: 4, title: 'Pricing', parent: 0 } ] );
		await run( { action: 'delete', page: 4 } );
		await expect( save( current.changed ) ).rejects.toThrow( 'This page was deleted.' );
		expect( await run( { action: 'list' } ) ).toEqual( { pages: [] } );

		// Include a page with an unpublished ancestor and titles beyond the bot's list cap.
		await fs.writeFile(
			path.join( home, 'pages.json' ),
			JSON.stringify( [
				Object.fromEntries(
					Array.from( { length: 201 }, ( _, i ) => [
						i + 1,
						{
							id: i + 1,
							title: `Page ${ String( i + 1 ).padStart( 3, '0' ) }`,
							parent: i === 0 ? 500 : 0,
							content: 'Notes',
						},
					] )
				),
				202,
			] )
		);
		const capped = await bot.read( {} );
		expect( capped.more ).toBe( true );
		expect( capped.pages ).toHaveLength( 200 );
		expect( capped.pages?.[ 0 ] ).toEqual( { id: 1, title: 'Page 001', parent: 0 } );
		expect( await bot.read( { query: 'Page 201' } ) ).toMatchObject( {
			pages: [ { id: 201, inside: '' } ],
		} );
	}
);
