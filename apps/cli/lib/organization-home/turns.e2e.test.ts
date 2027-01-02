import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getPhpBinaryPath } from 'cli/lib/dependency-management/paths';
import { ensurePhpBinaryAvailable } from 'cli/lib/dependency-management/php-binary';
import { HOME_MU_PLUGIN } from './php';

const phpVersion = resolveSupportedPhpVersion( DEFAULT_PHP_VERSION );

// Like Agents API 0.104, which starts every bot a message mentions before the first one answers.
const AGENTS_API = `<?php
namespace AgentsAPI\\Core\\Database\\Chat { class WP_Agent_Conversation_Member_Store { static function site_policy() { return array(); } } }
namespace {
class Home { static $options = array(); static $handler; static $ended = array(); }
function add_action() {}
function add_filter( $name, $callback ) { if ( 'wp_agent_chat_handler' === $name ) { Home::$handler = $callback(); } }
function is_wp_error() { return false; }
function get_users() { return array( 1 ); }
function wp_set_current_user() {}
function wp_json_encode( $value ) { return json_encode( $value ); }
function get_option( $name, $default = false ) { return Home::$options[ $name ] ?? $default; }
function update_option( $name, $value ) { Home::$options[ $name ] = $value; }
function delete_option( $name ) { unset( Home::$options[ $name ] ); }
function wp_get_ability( $name ) {
	return new class( $name ) {
		function __construct( private $name ) {}
		function execute( $input ) { return run( $this->name, $input ); }
	};
}
function run( $name, $input ) {
	switch ( $name ) {
		case 'datamachine/list-agents':
			return array( 'agents' => array() );
		case 'agents/create-channel':
			return array( 'channel' => array( 'id' => 1 ) );
		case 'agents/list-members':
			return array( 'members' => array() );
		case 'agents/create-conversation-session':
			return array( 'session' => array( 'session_id' => 'chat' ) );
		case 'agents/set-chat-run-status':
			Home::$ended[] = $input['run_id'] . ' ' . $input['status'];
			return array();
		case 'agents/chat':
			foreach ( $input['mentions'] as $mention ) {
				( Home::$handler )( array( 'agent' => $mention['id'], 'run_id' => 'run-' . $mention['id'], '_agents_run_claim_token' => 'claim', 'session_id' => 'chat' ) );
			}
	}
	return array();
}
}
`;

describe( 'turns in the organization’s home', { tags: [ 'e2e' ] }, () => {
	let directory = '';
	beforeAll( () => ensurePhpBinaryAvailable( phpVersion ), 120_000 );
	afterEach( () => fs.rmSync( directory, { recursive: true, force: true } ) );

	it.each( [
		[ 'completed', 'ledger', [ 'run-baker completed', 'run-ledger completed' ] ],
		[ 'cancelled', null, [ 'run-baker cancelled', 'run-ledger cancelled' ] ],
	] )( 'takes the next mentioned bot’s turn once the first is %s', ( status, next, ended ) => {
		directory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-home-turns-' ) );
		fs.writeFileSync( path.join( directory, 'agents-api.php' ), AGENTS_API );
		fs.writeFileSync( path.join( directory, 'home.php' ), HOME_MU_PLUGIN );
		fs.writeFileSync(
			path.join( directory, 'main.php' ),
			`<?php
			require __DIR__ . '/agents-api.php';
			require __DIR__ . '/home.php';
			$mention = static fn( $id ) => array( 'type' => 'agent', 'id' => $id );
			$first   = studio_take_turn( array( 'chat' => 'chat', 'message' => 'Hi', 'mentions' => array( $mention( 'baker' ), $mention( 'ledger' ) ) ) );
			$second  = studio_take_turn( array( 'chat' => 'chat', 'ended' => array( 'turn' => $first['turn'], 'status' => '${ status }' ) ) );
			$last    = $second['turn'] ? studio_take_turn( array( 'chat' => 'chat', 'ended' => array( 'turn' => $second['turn'], 'status' => '${ status }' ) ) ) : $second;
			echo json_encode( array( $first['turn']['agent'], $second['turn']['agent'] ?? null, $last['turn'], Home::$ended ) );`
		);
		const output = execFileSync(
			getPhpBinaryPath( phpVersion ),
			[ '-n', path.join( directory, 'main.php' ) ],
			{ encoding: 'utf8' }
		);
		expect( JSON.parse( output ) ).toEqual( [ 'baker', next, null, ended ] );
	} );
} );
