import { describe, expect, it, vi } from 'vitest';
import { applyToolPolicy } from '@studio/agent/core/tool-policy';
import { resolveConversationTools } from '@studio/agent/node/tools';
import { BOT_TOOL_CHOICES, STUDIO_TOOLS } from '@studio/common/sites/bot-tools';
import { createFakeHost } from './fake-host';

const execute = vi.fn( async () => ( { content: [], details: undefined } ) );
const NAMES = [
	'confirm_action',
	'save_memory',
	'Read',
	'wp_cli',
	'take_screenshot',
	'Write',
	'Bash',
	'new_tool',
];
const limit = ( policy: unknown ) =>
	applyToolPolicy(
		NAMES.map( ( name ) => ( { name, label: name, description: '', parameters: {}, execute } ) ),
		policy
	);
const READ = { mode: 'allow', tools: [], categories: [ 'studio-own', 'studio-read' ] };

describe( 'a bot’s tool policy', () => {
	it( 'are on the Bots screen, or only WordPress Studio’s agent has them', () => {
		const offered = Object.values( BOT_TOOL_CHOICES ).flatMap( ( { tools } ): string[] => tools );
		const host = {
			...createFakeHost(),
			ui: { control: vi.fn(), settings: {} },
			sendFeedback: vi.fn(),
			completer: {},
			imageGenerator: {},
			agentDesigns: true,
		};
		const tools = resolveConversationTools( host as never, {
			chatScope: { siteId: 'site', sessionId: 'chat' },
			bot: {
				name: 'Ledger',
				saveMemory: vi.fn(),
				knowledge: {},
				automations: {},
				saveSkill: vi.fn(),
				skills: {
					shared: [],
					own: [ { name: 'notes', description: 'Notes', instructions: 'Take notes.' } ],
				},
			} as never,
			imageGeneration: true,
			onAskUser: vi.fn(),
			tracks: {} as never,
		} ).map( ( { name } ) => name );
		expect( tools ).toEqual(
			expect.arrayContaining( [
				'search_chats',
				'publish_page',
				'save_skill',
				'Skill',
				'ui_settings',
			] )
		);
		expect( offered ).not.toContain( 'Skill' );
		// The Skills field governs Skill; the built-in chat controls are always available.
		expect(
			tools.filter(
				( name ) =>
					! [
						...offered,
						...STUDIO_TOOLS,
						'take_screenshot',
						'Skill',
						'AskUserQuestion',
						'confirm_action',
					].includes( name )
			)
		).toEqual( [] );
	} );

	it.each( [
		[ 'none', undefined, NAMES ],
		[ 'read-only', READ, NAMES.slice( 0, 5 ) ],
		[ 'chat only', { mode: 'allow', categories: [ 'studio-own' ] }, NAMES.slice( 0, 2 ) ],
		[ 'nothing named', { mode: 'allow' }, [ 'confirm_action' ] ],
		[ 'named tools', { mode: 'allow', tools: [ 'Bash' ] }, [ 'confirm_action', 'Bash' ] ],
		[
			'denied tools',
			{ mode: 'deny', tools: [ 'Bash', 'save_memory' ] },
			NAMES.filter( ( name ) => name !== 'Bash' && name !== 'save_memory' ),
		],
		[ 'an unknown mode', { mode: 'some', tools: [ 'Bash' ] }, [ 'confirm_action' ] ],
		[ 'unreadable tools', { mode: 'deny', tools: 'Bash' }, [ 'confirm_action' ] ],
		[ 'not a policy', 'Bash', [ 'confirm_action' ] ],
	] )( 'leaves the right tools with %s', ( _, policy, names ) => {
		expect( limit( policy ).map( ( { name } ) => name ) ).toEqual( names );
	} );

	it( 'keeps a tool named for looking to its reading calls', async () => {
		const [ , wpCli ] = limit( { mode: 'allow', tools: [ 'wp_cli:read' ] } );
		execute.mockClear();
		await expect( wpCli.execute( '1', { command: 'post delete 4' } ) ).rejects.toThrow( 'Not run' );
		await wpCli.execute( '1', { command: 'post list' } );
		expect( execute ).toHaveBeenCalledOnce();
	} );

	it( 'looking only, a screenshot never replaces the theme thumbnail', async () => {
		execute.mockClear();
		const tool = limit( READ ).find( ( item ) => item.name === 'take_screenshot' )!;
		await tool.execute( '1', { path: '/', themeScreenshot: true } );
		expect( execute ).toHaveBeenCalledWith(
			'1',
			{ path: '/', themeScreenshot: false },
			undefined,
			undefined
		);
	} );

	it.each( [
		[ 'wp_cli', { command: 'post list --post_type=page' }, true ],
		[ 'wp_cli', { command: 'post meta get 4 color' }, true ],
		[ 'wp_cli', { command: 'post create list' }, false ],
		[ 'wp_cli', { command: 'option update list 1' }, false ],
		[ 'wp_cli', { command: 'eval "unlink( 1 );" list' }, false ],
		[ 'wp_cli', { command: 'post list --exec="unlink( 1 );"' }, false ],
		[ 'wp_cli', { command: 'post list "--require=/tmp/a.php"' }, false ],
		[ 'wp_cli', { command: '--exec=a post list' }, false ],
		[ 'take_screenshot', { url: 'http://localhost' }, true ],
	] )( 'looking only, %s with %j runs: %s', async ( name, params, runs ) => {
		execute.mockClear();
		const tool = limit( READ ).find( ( item ) => item.name === name )!;
		await tool.execute( '1', params ).catch( () => {} );
		expect( execute ).toHaveBeenCalledTimes( runs ? 1 : 0 );
	} );
} );
