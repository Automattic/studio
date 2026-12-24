// How WordPress Studio and the organization's home name the bots of a chat. The browser uses this too.

// Studio's own agent, as the home and its chats name it.
export const STUDIO_BOT = { id: 'studio', name: 'WordPress Studio' };

/** A bot that lives on a local site, in chats beside the organization's own bots. */
export const getSiteBotId = ( siteId: string, agentId: string ) => `${ siteId }-${ agentId }`;
