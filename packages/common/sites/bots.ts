// How WordPress Studio and the organization's home name the bots of a chat. The browser uses this too.

// Studio's own agent, as the home and its chats name it.
import studioIcon from './app-icon.png?inline';

export const STUDIO_BOT = { id: 'studio' as const, name: 'WordPress Studio', icon: studioIcon };

/** The model a bot runs on and the provider it was picked from. */
export interface BotModel {
	provider?: string;
	model?: string;
}

/**
 * The models a bot can run on, best first: its own, then its home's default. Each is tried on the
 * provider it was picked from, then on the one WordPress Studio usually uses, whose default model is
 * what's left when none of them can run.
 */
export function listBotModels< Provider extends string >(
	bot: ( BotModel & { fallback?: BotModel } ) | undefined,
	providers: readonly Provider[],
	usual: Provider
): { provider: Provider; model: string }[] {
	return [ bot, bot?.fallback ].flatMap( ( choice ) => {
		const { model } = choice ?? {};
		if ( ! model ) return [];
		const own = providers.find( ( id ) => id === choice?.provider );
		return [ ...new Set( own ? [ own, usual ] : [ usual ] ) ].map( ( provider ) => ( {
			provider,
			model,
		} ) );
	} );
}

/** Whether a bot takes part in a site's chats: one without sites of its own is in every chat. */
export const isBotOnSite = ( { sites }: { sites?: string[] }, siteId?: string ) =>
	! sites || ( !! siteId && sites.includes( siteId ) );

/** A bot that lives on a local site, in chats beside the organization's own bots. */
export const getSiteBotId = ( siteId: string, agentId: string ) => `${ siteId }-${ agentId }`;
