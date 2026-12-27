import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { expect, it } from 'vitest';
import { readBotFiles } from './index';
import { HOME_MU_PLUGIN } from './php';

it( 'reads a bot’s latest memory, leaving out empty and missing files', async () => {
	const root = await fs.mkdtemp( path.join( os.tmpdir(), 'organization-home-' ) );
	const file = ( filename: string ) => ( {
		filename,
		layer: 'agent',
		path: path.join( root, filename ),
	} );
	const bot = {
		id: 'ledger',
		name: 'Ledger',
		files: [ file( 'MEMORY.md' ), file( 'SOUL.md' ), file( 'GONE.md' ) ],
	};
	try {
		await fs.writeFile( path.join( root, 'SOUL.md' ), '\n' );
		await fs.writeFile( path.join( root, 'MEMORY.md' ), 'Blue Heron pays on the 9th.' );
		await readBotFiles( bot );
		await fs.writeFile( path.join( root, 'MEMORY.md' ), 'Grey Seal pays on the 21st.' );
		expect( await readBotFiles( bot ) ).toEqual( {
			name: 'Ledger',
			isStudio: false,
			files: [ { filename: 'MEMORY.md', layer: 'agent', content: 'Grey Seal pays on the 21st.' } ],
		} );
	} finally {
		await fs.rm( root, { recursive: true, force: true } );
	}
} );

it.skipIf( spawnSync( 'php', [ '--version' ] ).status !== 0 )(
	'uses a chat’s saved response policy when sending, without changing other chats or inherited fields',
	() => {
		const output = execFileSync( 'php', {
			encoding: 'utf8',
			input: `${ HOME_MU_PLUGIN }
$options = array( 'studio_channel' => 'general' );
$members = array( 'general' => array( 'agent:studio' => array( 'respond' => 'always' ) ) );
$counter = 0;
function add_action( ...$args ) {}
function add_filter( ...$args ) {}
function is_wp_error( $value ) { return false; }
function get_users( $args ) { return array( 1 ); }
function wp_set_current_user( $id ) {}
function get_option( $key, $default ) { return $GLOBALS['options'][$key] ?? $default; }
function update_option( $key, $value, ...$args ) { $GLOBALS['options'][$key] = $value; }
class TestMemberStore {
	static function site_policy() { return array(); }
}
class_alias( TestMemberStore::class, 'AgentsAPI\\Core\\Database\\Chat\\WP_Agent_Conversation_Member_Store' );
class WP_Agents_Registry {
	static function get_instance() { return new self(); }
	function register( ...$args ) {}
}
function wp_get_ability( $name ) {
	return new class( $name ) {
		function __construct( private string $name ) {}
		function execute( $input ) {
			global $counter, $members, $replies;
			switch ( $this->name ) {
				case 'datamachine/list-agents': return array( 'agents' => array() );
				case 'agents/create-conversation-session':
					return array( 'session' => array( 'session_id' => 'chat-' . ++$counter ) );
				case 'agents/list-members':
					$rows = $members[$input['scope']['id']] ?? array();
					return array( 'members' => array_map( static fn( $member ) => array( 'member' => $member, 'overrides' => $rows[$member], 'policy' => $rows[$member] ), array_keys( $rows ) ) );
				case 'agents/update-member':
					$id = $input['scope']['id'];
					if ( 'remove' === $input['operation'] ) unset( $members[$id][$input['member']] );
					else $members[$id][$input['member']] = $input['policy'];
					return array( 'success' => true );
				case 'agents/chat':
					foreach ( ( $members[$input['session_id']] ?? array() ) + $members['general'] as $member => $policy ) {
						if ( 'always' === ( $policy['respond'] ?? 'mention' ) ) $replies[] = $member;
					}
					return array();
			}
			throw new Exception( $this->name );
		}
	};
}
$input = array( 'session' => 'one', 'siteBots' => array( array( 'id' => 'shop-ledger', 'name' => 'Ledger', 'policy' => array( 'respond' => 'mention', 'criteria' => 'Rent' ) ) ) );
$preview = studio_chat_members( $input );
$before_save = $counter;
studio_chat_members( $input + array( 'changes' => array( 'shop-ledger' => array( 'respond' => 'always' ) ) ) );
$input['siteBots'][0]['policy']['criteria'] = 'Invoices';
$replies = array();
$first = studio_take_turn( $input + array( 'message' => 'What is due?', 'mentions' => array() ) );
$first_replies = $replies;
$replies = array();
$input['session'] = 'two';
$second = studio_take_turn( $input + array( 'message' => 'What is due?', 'mentions' => array() ) );
echo json_encode( array( $before_save, $preview->{'shop-ledger'}, $first_replies, $replies, $members[$first['chat']]['agent:shop-ledger'], $counter ) );`,
		} );
		expect( JSON.parse( output ) ).toEqual( [
			0,
			{ policy: { respond: 'mention', criteria: 'Rent' }, overrides: {} },
			[ 'agent:shop-ledger', 'agent:studio' ],
			[ 'agent:studio' ],
			{ respond: 'always', criteria: 'Invoices' },
			2,
		] );
	}
);
