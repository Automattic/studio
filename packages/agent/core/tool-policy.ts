import {
	OWN_TOOLS,
	OWN_TOOLS_CATEGORY,
	parseToolPolicy,
	READ_TOOLS,
	READ_TOOLS_CATEGORY,
	READS_ONLY,
} from '@studio/common/sites/bot-tools';
import { splitCommandArgs } from '@studio/agent/core/tools/wp-cli';
import type { AgentTool } from '@earendil-works/pi-agent-core';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTool = AgentTool< any > & {
	ability?: string;
	annotations?: { readOnlyHint?: boolean };
};

// Asking the user something is part of the chat, so a bot has these whatever its policy says.
const CHAT_TOOLS = new Set( [ 'AskUserQuestion', 'confirm_action' ] );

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

type Params = Record< string, unknown >;

// For the tools that can also change something, the call that only reads, or undefined when it
// would change something.
const READING_CALLS: Record< string, ( params: Params ) => Params | undefined > = {
	// It can also save the picture in a theme.
	take_screenshot: ( params ) => ( { ...params, themeScreenshot: false } ),
	wp_cli: ( params ) =>
		typeof params.command === 'string' && readsWithWpCli( params.command ) ? params : undefined,
};

/**
 * The tools a bot's policy leaves it, following the Agents API: `allow` keeps only what it names and
 * `deny` drops that. The others are never given to the model, so it can't call them.
 */
export function applyToolPolicy(
	tools: AnyTool[],
	toolPolicy: unknown,
	// Home bots' Skill tool is governed by their skill selection, not the tool policy.
	skillCatalogControlsAccess = false
): AnyTool[] {
	const policy = parseToolPolicy( toolPolicy );
	if ( ! policy ) {
		return tools;
	}
	const named = new Set( [
		...policy.tools,
		// Older policies included Skill in this category. Home bots use their catalog instead.
		...( policy.categories.includes( OWN_TOOLS_CATEGORY ) ? [ ...OWN_TOOLS, 'Skill' ] : [] ),
		...( policy.categories.includes( READ_TOOLS_CATEGORY ) ? READ_TOOLS : [] ),
	] );
	return tools.flatMap( ( tool ) => {
		if ( CHAT_TOOLS.has( tool.name ) || ( skillCatalogControlsAccess && tool.name === 'Skill' ) ) {
			return [ tool ];
		}
		const isNamed =
			named.has( tool.name ) ||
			( !! tool.ability &&
				( named.has( tool.ability ) ||
					// The site's abilities that only read are among the tools that do.
					( !! tool.annotations?.readOnlyHint &&
						policy.categories.includes( READ_TOOLS_CATEGORY ) ) ) );
		const reads = named.has( `${ tool.name }${ READS_ONLY }` )
			? READING_CALLS[ tool.name ]
			: undefined;
		if ( policy.mode === 'deny' ) {
			return isNamed || reads ? [] : [ tool ];
		}
		if ( isNamed ) {
			return [ tool ];
		}
		return reads ? [ withReadsOnly( tool, reads ) ] : [];
	} );
}

function withReadsOnly(
	tool: AnyTool,
	reading: ( params: Params ) => Params | undefined
): AnyTool {
	return {
		...tool,
		execute: async ( toolCallId, params, signal, onUpdate ) => {
			const call = reading( params );
			if ( ! call ) {
				throw new Error(
					`Not run: your access is read-only, and this ${
						tool.name
					} call isn't one known to only read.${
						tool.name === 'wp_cli'
							? ` These commands are: ${ [ ...READING_COMMANDS ].join( ', ' ) }.`
							: ''
					} The user can change what you may use in Settings → Bots.`
				);
			}
			return tool.execute( toolCallId, call, signal, onUpdate );
		},
	};
}
