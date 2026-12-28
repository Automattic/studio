// What a bot may use, kept in the home as the Agents API's tool policy, so it stays with the bot.
// The browser uses this too.

/** The category of the tools that look at sites and files without changing them. */
export const READ_TOOLS_CATEGORY = 'studio-read';

/** The choices the Bots screen offers. Finer ones wouldn't hold: a bot that can write a file or run
 * a command can do everything the others do. */
export const BOT_TOOL_ACCESS = [ 'all', 'read', 'chat' ] as const;
export type BotToolAccess = ( typeof BOT_TOOL_ACCESS )[ number ];

export interface ToolPolicy {
	mode: 'allow' | 'deny';
	tools: string[];
	categories: string[];
}

const isListOfNames = ( value: unknown ): value is string[] =>
	Array.isArray( value ) && value.every( ( name ) => typeof name === 'string' );

/** A bot's tool policy, if it has one. One that can't be read allows nothing. */
export function parseToolPolicy( policy: unknown ): ToolPolicy | undefined {
	if ( policy === undefined || policy === null ) {
		return undefined;
	}
	const { mode, tools = [], categories = [] } = policy as Partial< ToolPolicy >;
	return ( mode === 'allow' || mode === 'deny' ) &&
		isListOfNames( tools ) &&
		isListOfNames( categories )
		? { mode, tools, categories }
		: { mode: 'allow', tools: [], categories: [] };
}

/** Which of the choices a policy is. None for one that was written elsewhere. */
export function getBotToolAccess( policy: unknown ): BotToolAccess | undefined {
	const parsed = parseToolPolicy( policy );
	if ( ! parsed ) {
		return 'all';
	}
	if ( parsed.mode === 'deny' || parsed.tools.length ) {
		return undefined;
	}
	if ( ! parsed.categories.length ) {
		return 'chat';
	}
	return parsed.categories.every( ( name ) => name === READ_TOOLS_CATEGORY ) ? 'read' : undefined;
}
