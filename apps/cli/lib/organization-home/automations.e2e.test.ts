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

// What the home's code uses of WordPress and Data Machine 0.284.0. Like there, IDs only go up, and an
// export numbers what's in it from 1, by name.
const DATA_MACHINE = `<?php
define( 'DISABLE_WP_CRON', true );
class WP_Error { function __construct( public $message ) {} function get_error_message() { return $this->message; } }
class Data { static $flows = array(); static $processed = array(); static $feed = array(); static $fail = ''; static $jobs = array(); static $next = 1; }
function add_filter() {}
function add_action() {}
function is_wp_error( $value ) { return $value instanceof WP_Error; }
function wp_json_encode( $value ) { return json_encode( $value ); }
function wp_slash( $value ) { return $value; }
function wp_timezone_string() { return 'Europe/Amsterdam'; }
function wp_timezone() { return new DateTimeZone( wp_timezone_string() ); }
function wp_date( $format, $time ) { return ( new DateTimeImmutable( '@' . $time ) )->setTimezone( wp_timezone() )->format( $format ); }
function get_users() { return array( 1 ); }
function wp_set_current_user() {}
function get_option( $name, $default = false ) { return $default; }
function update_option() {}
function wp_get_ability( $name ) {
	return new class( $name ) {
		function __construct( private $name ) {}
		function execute( $input ) {
			return Data::$fail === $this->name ? new WP_Error( 'It failed.' ) : run( $this->name, $input );
		}
	};
}
function add_flow( $agent, $name, $enabled = true, $search = null ) {
	$id     = Data::$next++;
	$sends  = array( 'agent' => $agent, 'message' => $name, 'session_id' => "chat-$id" );
	$config = array( "step_$id" => array( 'step_type' => 'message', 'handler_config' => $sends, 'flow_step_settings' => $sends ) );
	if ( null !== $search ) {
		$config = array( "feed_$id" => array( 'step_type' => 'fetch', 'handler_slugs' => array( 'rss' ), 'handler_configs' => array( 'rss' => array( 'feed_url' => 'https://example.com/feed/', 'search' => $search ) ) ) ) + $config;
	}
	Data::$flows[ $id ] = array( 'flow_id' => $id, 'pipeline_id' => $id, 'flow_name' => $name, 'flow_config' => $config, 'enabled' => $enabled, 'next_run' => null, 'last_run' => null, 'scheduling_config' => array( 'enabled' => $enabled, 'cron_expression' => '0 9 * * 5', 'studio' => array( 'chat' => 'c', 'when' => 'Fridays', 'reads' => null === $search ? null : 'https://example.com/feed/' ) ) );
	return $id;
}
function run( $name, $input ) {
	switch ( $name ) {
		case 'datamachine/list-agents':
			return array( 'agents' => array( array( 'agent_id' => 1, 'agent_slug' => 'other' ), array( 'agent_id' => 2, 'agent_slug' => 'ledger' ) ) );
		case 'agents/create-channel':
			return array( 'channel' => array( 'id' => 1 ) );
		case 'agents/list-members':
			return array( 'members' => array() );
		case 'agents/create-conversation-session':
			return array( 'session' => array( 'session_id' => 'chat-new' ) );
		case 'datamachine/get-flows':
			return array( 'flows' => array_values( Data::$flows ) );
		case 'datamachine/get-handlers':
			return array( 'handlers' => array( 'rss' => array( 'label' => 'RSS', 'description' => '', 'requires_auth' => false ) ) );
		case 'datamachine/get-handler-config-fields':
			return array( 'fields' => array( 'feed_url' => array( 'label' => 'Feed', 'type' => 'text', 'required' => true ), 'search' => array( 'label' => 'Search', 'type' => 'text' ) ) );
		case 'datamachine/get-jobs':
			return array( 'jobs' => Data::$jobs[ $input['flow_id'] ] ?? array() );
		case 'datamachine/export-agent':
			$flows = array_values( array_filter( Data::$flows, static fn( $flow ) => $input['agent'] === end( $flow['flow_config'] )['handler_config']['agent'] ) );
			usort( $flows, static fn( $a, $b ) => strcmp( $a['flow_name'], $b['flow_name'] ) );
			$bundle = array( 'agent' => array(), 'pipelines' => array(), 'flows' => array() );
			foreach ( $flows as $index => $flow ) {
				$bundle['pipelines'][] = array( 'original_id' => $index + 1, 'portable_slug' => $flow['flow_name'] );
				$bundle['flows'][]     = array( 'original_id' => $index + 1, 'original_pipeline_id' => $index + 1 ) + $flow;
			}
			return array( 'bundle' => $bundle );
		case 'datamachine/test-handler':
			$found = array_filter( Data::$feed, static fn( $item ) => str_contains( $item, $input['config']['search'] ) );
			return array( 'packets' => array_values( array_map( static fn( $item ) => array( 'metadata' => array( 'handler' => 'rss', 'item_identifier' => $item ) ), $found ) ) );
		case 'datamachine/processed-items-find-never-processed':
			return array( 'never_processed' => array_values( array_diff( $input['candidate_identifiers'], Data::$processed[ $input['flow_step_id'] ] ?? array() ) ) );
		case 'datamachine/mark-items-processed':
			Data::$processed[ $input['flow_step_id'] ] = $input['item_identifiers'];
			return array();
		case 'datamachine/create-pipeline':
			// Scheduled unless it says otherwise.
			$schedule = $input['flow_config']['scheduling_config'];
			$id       = add_flow( 'ledger', $input['pipeline_name'], $schedule['enabled'] ?? true, 'bakery' );
			return array( 'flow_id' => $id, 'pipeline_id' => $id );
		case 'datamachine/delete-pipeline':
			unset( Data::$flows[ $input['pipeline_id'] ] );
			return array();
		case 'datamachine/update-flow':
			Data::$flows[ $input['flow_id'] ]['scheduling_config'] = $input['scheduling_config'];
			Data::$flows[ $input['flow_id'] ]['enabled']           = $input['scheduling_config']['enabled'];
			return array();
	}
	return array();
}
`;

describe( 'the automations of the organization’s home', { tags: [ 'e2e' ] }, () => {
	let directory = '';
	beforeAll( () => ensurePhpBinaryAvailable( phpVersion ), 120_000 );
	afterEach( () => fs.rmSync( directory, { recursive: true, force: true } ) );

	// Runs the home's own code, and resolves with what the script returns.
	function run( script: string ) {
		directory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-home-automations-' ) );
		const write = ( name: string, content: string ) => {
			fs.writeFileSync( path.join( directory, name ), content );
			return `require __DIR__ . '/${ name }';`;
		};
		const main = [
			'<?php',
			write( 'data-machine.php', DATA_MACHINE ),
			write( 'home.php', HOME_MU_PLUGIN ),
			`echo json_encode( ( static function () { ${ script } } )() );`,
		].join( '\n' );
		write( 'main.php', main );
		return JSON.parse(
			execFileSync( getPhpBinaryPath( phpVersion ), [ '-n', path.join( directory, 'main.php' ) ], {
				encoding: 'utf8',
			} )
		);
	}

	const CHANGE_FILTER = `
		studio_change_automations( array( 'save' => array(
			'id' => $id, 'name' => 'Digest', 'message' => 'Sum it up.', 'schedule' => '0 9 * * 5', 'when' => 'Fridays',
			'source' => array( 'type' => 'rss', 'settings' => array( 'feed_url' => 'https://example.com/feed/', 'search' => 'bakery' ) ),
		) ) );`;

	it( 'exports every automation of a bot whose automations aren’t the first', () => {
		const { bundle, running, paused } = run( `
			add_flow( 'other', 'First' );
			add_flow( 'other', 'Second' );
			add_flow( 'ledger', 'Zebra' );
			add_flow( 'ledger', 'Invoices' );
			add_flow( 'ledger', 'Archive', false );
			return studio_export_bot( 'ledger' );` );
		expect( { running, paused } ).toEqual( {
			running: [ 'chat-3', 'chat-4' ],
			paused: [ 'chat-5' ],
		} );
		expect( bundle.flows.map( ( flow: { flow_name: string } ) => flow.flow_name ) ).toEqual( [
			'Archive',
			'Invoices',
			'Zebra',
		] );
		expect( bundle.pipelines ).toHaveLength( 3 );
	} );

	it( 'still sends what an automation hadn’t sent when its filter changes', () => {
		const seen = run( `
			Data::$feed = array( 'old bakery', 'old library', 'new bakery' );
			$id = add_flow( 'ledger', 'Digest', true, '' );
			Data::$processed[ "feed_$id" ] = array( 'old bakery', 'old library' );
			${ CHANGE_FILTER }
			return Data::$processed[ 'feed_' . array_key_last( Data::$flows ) ];` );
		expect( seen ).toEqual( [ 'old bakery' ] );
	} );

	it( 'keeps only the automation there was when its change fails', () => {
		const result = run( `
			Data::$feed = array( 'old bakery' );
			$id = add_flow( 'ledger', 'Before', true, '' );
			Data::$processed[ "feed_$id" ] = Data::$feed;
			Data::$fail = 'datamachine/mark-items-processed';
			try {
				${ CHANGE_FILTER }
			} catch ( Exception $error ) {
				return array( $error->getMessage(), array_column( Data::$flows, 'enabled', 'flow_name' ) );
			}` );
		expect( result ).toEqual( [
			'datamachine/mark-items-processed: It failed.',
			{ Before: true },
		] );
	} );

	it( 'drops a single run once it’s done, and keeps one that failed to try again', () => {
		const result = run( `
			$once = static function ( $name, $status ) {
				$id = add_flow( 'ledger', $name );
				Data::$flows[ $id ]['scheduling_config'] = array( 'interval' => 'one_time', 'timestamp' => strtotime( '2027-01-04 08:00 UTC' ) ) + Data::$flows[ $id ]['scheduling_config'];
				$flow = studio_get_automation( $id );
				// Data Machine forgets the schedule when it ends.
				Data::$flows[ $id ]['scheduling_config'] = array( 'interval' => 'manual' );
				Data::$jobs[ $id ] = array( array( 'job_id' => 9, 'status' => $status ) );
				return studio_finish_once( $flow );
			};
			$failed = array( $once( 'Done', 'completed' ), $once( 'Broken', 'failed - chat_run_failed' ) );
			return array( $failed, array_column( studio_list_automations(), 'schedule', 'name' ), array_column( Data::$flows, 'enabled', 'flow_name' ) );` );
		expect( result ).toEqual( [
			[ false, true ],
			{ Broken: '2027-01-04 09:00' },
			{ Broken: false },
		] );
	} );
} );
