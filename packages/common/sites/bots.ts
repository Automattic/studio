// How WordPress Studio and the organization's home name the bots of a chat. The browser uses this too.

// Studio's own agent, as the home and its chats name it.
export const STUDIO_BOT = { id: 'studio', name: 'WordPress Studio' };

/** Whether a bot takes part in a site's chats: one without sites of its own is in every chat. */
export const isBotOnSite = ( { sites }: { sites?: string[] }, siteId?: string ) =>
	! sites || ( !! siteId && sites.includes( siteId ) );

/** A bot that lives on a local site, in chats beside the organization's own bots. */
export const getSiteBotId = ( siteId: string, agentId: string ) => `${ siteId }-${ agentId }`;
