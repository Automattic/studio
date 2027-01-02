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
class Home { static $options = array(); static $handler; static $ended = array(); static $members = array(); static $sessions = 0; }
class WP_Agents_Registry {
	static function get_instance() { return new self(); }
	function register() {}
}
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
			return array( 'members' => array_values( Home::$members[ implode( ':', $input['scope'] ) ] ?? array() ) );
		case 'agents/update-member':
			$scope = implode( ':', $input['scope'] );
			$member = $input['member'];
			if ( 'set' === $input['operation'] ) {
				Home::$members[ $scope ][ $member ] = array( 'member' => $member, 'policy' => $input['policy'], 'overrides' => $input['policy'] );
			} else {
				unset( Home::$members[ $scope ][ $member ] );
			}
			return array();
		case 'agents/create-conversation-session':
			return array( 'session' => array( 'session_id' => 'chat-' . ++Home::$sessions ) );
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

	function runHome( script: string ) {
		directory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-home-turns-' ) );
		fs.writeFileSync( path.join( directory, 'agents-api.php' ), AGENTS_API );
		fs.writeFileSync( path.join( directory, 'home.php' ), HOME_MU_PLUGIN );
		fs.writeFileSync(
			path.join( directory, 'main.php' ),
			`<?php
			require __DIR__ . '/agents-api.php';
			require __DIR__ . '/home.php';
			${ script }`
		);
		return JSON.parse(
			execFileSync( getPhpBinaryPath( phpVersion ), [ '-n', path.join( directory, 'main.php' ) ], {
				encoding: 'utf8',
			} )
		);
	}

	it( 'shares old and new General policies with turns without mixing scopes', () => {
		const result = runHome( `
			$computer = array( 'general' => true, 'siteBots' => array(), 'channelScope' => true );
			$site_bot = array( 'id' => 'shop-helper', 'name' => 'Helper', 'policy' => array( 'respond' => 'always' ) );
			$site = array( 'generalSite' => 'shop', 'site' => 'shop', 'siteBots' => array( $site_bot ) ) + $computer;
			$main = array( 'session' => 'main', 'mainSession' => 'main' ) + $computer;
			update_option( 'studio_chat_main', 'wp-main' );
			update_option( 'studio_chat_policy_wp-main', array( 'studio' => array( 'respond' => 'never' ) ) );
			update_option( 'studio_chat_own', 'wp-own' );
			update_option( 'studio_chat_policy_wp-own', array( 'studio' => array( 'respond' => 'always' ) ) );
			$thread = static fn( $id ) => array( 'session' => $id, 'channelScope' => false ) + $main;
			$check = static function ( $input ) {
				$shown = (array) studio_chat_members( $input );
				$turn = studio_take_turn( array( 'message' => 'Hello', 'mentions' => array() ) + $input );
				$members = Home::$members[ 'session:' . $turn['chat'] ] ?? array();
				return array( $shown['studio']['policy']->respond, $members['agent:studio']['policy']['respond'] ?? null, $turn['studioFallback'] );
			};
			$inherited = $check( $thread( 'follows' ) );
			$own = $check( $thread( 'own' ) );
			$before = Home::$sessions;
			studio_chat_members( array( 'changes' => array( 'shop-helper' => array( 'respond' => 'never' ) ) ) + $site );
			$site_policy = ( (array) studio_chat_members( $site ) )['shop-helper']['policy']->respond;
			$no_new_chat = Home::$sessions === $before;
			$still_inherited = $check( $thread( 'follows' ) );
			studio_chat_members( array( 'changes' => array( 'studio' => null ) ) + $main );
			$reset = $check( $thread( 'follows' ) );
			$site_turn = studio_take_turn( array( 'message' => 'Hello', 'mentions' => array() ) + $site );
			$stopped = (array) studio_chat_members( array( 'siteBots' => array() ) + $site );
			studio_run( 'agents/update-member', array( 'scope' => array( 'type' => 'channel', 'id' => 1 ),
				'member' => 'agent:studio', 'operation' => 'set', 'policy' => array( 'respond' => 'never' ) ) );
			update_option( 'studio_explicit_bot_defaults', array( 'studio' => true ) );
			$explicit = $check( $thread( 'follows' ) );
			echo json_encode( array( $inherited, $own, $no_new_chat, $still_inherited, $reset, $site_policy,
				Home::$members[ 'session:' . $site_turn['chat'] ]['agent:shop-helper']['policy']['respond'],
				isset( $stopped['shop-helper'] ), $explicit,
				Home::$members['channel:1']['agent:studio']['policy']['respond'] ) );
		` );
		expect( result ).toEqual( [
			[ 'never', 'never', false ],
			[ 'always', 'always', false ],
			true,
			[ 'never', 'never', false ],
			[ 'fallback', 'mention', true ],
			'never',
			'never',
			false,
			[ 'never', 'never', false ],
			'never',
		] );
	} );

	it.each( [
		[ 'completed', 'ledger', [ 'run-baker completed', 'run-ledger completed' ] ],
		[ 'cancelled', null, [ 'run-baker cancelled', 'run-ledger cancelled' ] ],
	] )( 'takes the next mentioned bot’s turn once the first is %s', ( status, next, ended ) => {
		const output = runHome( `
			$mention = static fn( $id ) => array( 'type' => 'agent', 'id' => $id );
			$first   = studio_take_turn( array( 'chat' => 'chat', 'message' => 'Hi', 'mentions' => array( $mention( 'baker' ), $mention( 'ledger' ) ) ) );
			$second  = studio_take_turn( array( 'chat' => 'chat', 'ended' => array( 'turn' => $first['turn'], 'status' => '${ status }' ) ) );
			$last    = $second['turn'] ? studio_take_turn( array( 'chat' => 'chat', 'ended' => array( 'turn' => $second['turn'], 'status' => '${ status }' ) ) ) : $second;
			echo json_encode( array( $first['turn']['agent'], $second['turn']['agent'] ?? null, $last['turn'], Home::$ended ) );` );
		expect( output ).toEqual( [ 'baker', next, null, ended ] );
	} );
} );
