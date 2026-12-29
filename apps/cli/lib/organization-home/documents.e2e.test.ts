import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import type { SharedDocumentRequest } from '@studio/common/sites/shared-documents';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import yargs from 'yargs';
import { registerDocumentCommand } from 'cli/commands/ai/organization';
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
	function get_post_status( $id ) { return $GLOBALS['article'] && 1 === $id ? 'publish' : 'trash'; }
	function get_posts() {
		return $GLOBALS['article'] ? array( (object) array( 'ID' => 1, 'post_title' => $GLOBALS['article']['title'] ) ) : array();
	}
	function wp_get_ability( $name ) {
		return new class( $name ) {
			function __construct( private $name ) {}
			function execute( $input ) {
				global $article, $filters, $bots;
				if ( ! get_current_user_id() ) throw new \Exception( 'Not signed in' );
				$principal = isset( $filters['agents_api_execution_principal'] ) ? $filters['agents_api_execution_principal']() : null;
				switch ( $this->name ) {
					case 'datamachine/list-agents': return array( 'agents' => array() );
					case 'intelligence/wiki-read':
						return $article && $input === array( 'slug' => '1' ) ? array( 'success' => true, 'article' => $article ) : array( 'success' => false );
					case 'intelligence/wiki-create':
					case 'intelligence/wiki-update':
						$article = array( 'id' => 1, 'title' => $input['title'] ?? $article['title'], 'content' => $input['content'], 'modified' => '2026-11-20 12:00:00', 'last_editor' => $principal ? array( 'bot' => $bots[$principal] ) : array( 'person' => array( 'id' => get_current_user_id() ) ) );
						return array( 'success' => true, 'article' => $article );
					case 'intelligence/wiki-delete':
						if ( $input !== array( 'slug' => '1' ) || $principal || ! $article ) return array( 'success' => false, 'outcome' => 'rejected' );
						$article = null;
						return array( 'success' => true, 'outcome' => 'committed', 'message' => 'Deleted' );
				}
				throw new \Exception( 'Unexpected ability: ' . $this->name );
			}
		};
	}
	require __DIR__ . '/home.php';
	$store = __DIR__ . '/article.json';
	$article = is_file( $store ) ? json_decode( file_get_contents( $store ), true ) : null;
	$result = studio_dispatch_knowledge( json_decode( stream_get_contents( STDIN ), true ) );
	file_put_contents( $store, json_encode( $article ) );
	echo json_encode( array( 'result' => $result ) );
}`;

let directory: string;
beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-shared-documents-' ) );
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

async function run( request: SharedDocumentRequest ) {
	const input = path.join( directory, 'input.json' );
	await fs.writeFile( input, JSON.stringify( request ) );
	await registerDocumentCommand(
		yargs( [] ).option( 'path', { type: 'string', default: directory } )
	)
		.exitProcess( false )
		.parseAsync( [ 'organization-document', request.action, `--input-file=${ input }` ] );
	return vi.mocked( Logger.prototype.reportResult ).mock.lastCall?.[ 0 ];
}

it( 'lists nothing without setting up or reaching the home', async () => {
	const fetch = vi.fn();
	vi.stubGlobal( 'fetch', fetch );
	expect( await run( { action: 'list' } ) ).toEqual( { documents: [] } );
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
		const markdown = '# Handbook\n\n' + '- Keep `C:\\notes` private.\n'.repeat( 6000 );
		const bot = getHomeKnowledge( { id: 'editor', name: 'Copy editor' } );
		await run( { action: 'add', title: 'Handbook', content: markdown } );
		expect( await run( { action: 'list' } ) ).toEqual( {
			documents: [ { id: 1, title: 'Handbook' } ],
		} );
		await expect( run( { action: 'add', title: 'handbook', content: 'Again' } ) ).rejects.toThrow(
			'already a document with that title'
		);
		expect( await bot.read( { document: 1 } ) ).toMatchObject( {
			content: markdown,
			changedBy: 'the user',
			changed: '2026-11-20 12:00:00',
		} );
		const read = async () =>
			( await run( { action: 'read', document: 1 } ) ) as { changed: string };
		const { changed } = await read();
		await bot.save( { document: 1, content: 'Bot edit' } );
		const current = await read();
		expect( current ).toMatchObject( { content: 'Bot edit', changedBy: 'Copy editor' } );
		const save = ( version: string ) =>
			run( { action: 'save', document: 1, changed: version, content: 'Human edit' } );
		await expect( save( changed ) ).rejects.toThrow(
			'This document changed while you were editing it.'
		);
		expect( await read() ).toEqual( current );
		await save( current.changed );
		expect( await bot.read( { document: 1 } ) ).toMatchObject( {
			content: 'Human edit',
			changedBy: 'the user',
		} );
		await run( { action: 'delete', document: 1 } );
		await expect( save( current.changed ) ).rejects.toThrow( 'This document was deleted.' );
		expect( await run( { action: 'list' } ) ).toEqual( { documents: [] } );
	}
);
