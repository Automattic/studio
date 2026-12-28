import { parseToolPolicy, READ_TOOLS_CATEGORY } from '@studio/common/sites/bot-tools';
import { splitCommandArgs } from '@studio/agent/core/tools/wp-cli';
import type { AgentTool } from '@earendil-works/pi-agent-core';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTool = AgentTool< any >;

// A bot has these whatever its policy says: talking to the user, and its own memory, knowledge and
// automations. An automation's turns have the same limits.
const OWN_TOOLS = new Set( [
	'AskUserQuestion',
	'confirm_action',
	'Skill',
	'save_memory',
	'read_knowledge',
	'save_knowledge',
	'list_automations',
	'save_automation',
	'change_automation',
] );

// WP-CLI commands that only read, as the words they start with.
const READING_COMMANDS = new Set( [
	'comment count',
	'comment get',
	'comment list',
	'core version',
	'menu item list',
	'menu list',
	'option get',
	'option list',
	'plugin get',
	'plugin list',
	'plugin status',
	'post get',
	'post list',
	'post meta get',
	'post meta list',
	'post term list',
	'post-type get',
	'post-type list',
	'taxonomy get',
	'taxonomy list',
	'term get',
	'term list',
	'theme get',
	'theme list',
	'theme status',
	'user get',
	'user list',
] );
// Options of every WP-CLI command that run code or reach another site.
const UNSAFE_OPTION = /^--(exec|require|ssh|http|path|context|prompt)(=|$)/;

function readsWithWpCli( command: string ): boolean {
	// The same words the command runs with.
	const args = splitCommandArgs( command );
	return (
		! args.some( ( arg ) => UNSAFE_OPTION.test( arg ) ) &&
		[ 2, 3 ].some( ( words ) => READING_COMMANDS.has( args.slice( 0, words ).join( ' ' ) ) )
	);
}

// The tools that only look, by name, so a new one is left out until it's added here. One whose calls
// can also change something says which calls don't.
const READ_TOOLS = new Map< string, true | ( ( params: Record< string, unknown > ) => boolean ) >( [
	[ 'Read', true ],
	[ 'Grep', true ],
	[ 'Glob', true ],
	[ 'Ls', true ],
	[ 'site_list', true ],
	[ 'site_info', true ],
	[ 'site_connected_remote_sites', true ],
	[ 'preview_list', true ],
	[ 'inspect_design', true ],
	[ 'need_for_speed', true ],
	[ 'rank_me_up', true ],
	[ 'refresh_browser', true ],
	[ 'search_chats', true ],
	[ 'domain_lookup', true ],
	// It can also save the picture in a theme.
	[ 'take_screenshot', ( { themeScreenshot } ) => ! themeScreenshot ],
	[ 'wp_cli', ( { command } ) => typeof command === 'string' && readsWithWpCli( command ) ],
] );

/**
 * The tools a bot's policy leaves it, following the Agents API: `allow` keeps only what it names and
 * `deny` drops that. The others are never given to the model, so it can't call them.
 */
export function applyToolPolicy( tools: AnyTool[], toolPolicy: unknown ): AnyTool[] {
	const policy = parseToolPolicy( toolPolicy );
	if ( ! policy ) {
		return tools;
	}
	const namesReadTools = policy.categories.includes( READ_TOOLS_CATEGORY );
	return tools.flatMap( ( tool ) => {
		const reads = READ_TOOLS.get( tool.name );
		const isNamed = policy.tools.includes( tool.name );
		if ( OWN_TOOLS.has( tool.name ) ) {
			return [ tool ];
		}
		if ( policy.mode === 'deny' ) {
			return isNamed || ( namesReadTools && reads ) ? [] : [ tool ];
		}
		if ( isNamed ) {
			return [ tool ];
		}
		if ( ! namesReadTools || ! reads ) {
			return [];
		}
		return [ reads === true ? tool : withReadsOnly( tool, reads ) ];
	} );
}

function withReadsOnly(
	tool: AnyTool,
	reads: ( params: Record< string, unknown > ) => boolean
): AnyTool {
	return {
		...tool,
		execute: async ( toolCallId, params, signal, onUpdate ) => {
			if ( ! reads( params ) ) {
				throw new Error(
					`Not run: you can only look, and this ${ tool.name } call isn't one known to only read.${
						tool.name === 'wp_cli'
							? ` These commands are: ${ [ ...READING_COMMANDS ].join( ', ' ) }.`
							: ''
					} The user can change what you may use in Settings → Bots.`
				);
			}
			return tool.execute( toolCallId, params, signal, onUpdate );
		},
	};
}
