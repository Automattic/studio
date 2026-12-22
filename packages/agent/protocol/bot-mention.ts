// How the composer writes a mention of one of the site's bots: `@[Ledger](bot:ledger)`.
export const botMentionPattern = /@\[([^\]\n]{1,100})\]\(bot:([\w.-]+)\)/g;

/** The bots a message mentions, in order. A local site's message is for the first. */
export function getMentionedBots( text: string ): { id: string; name: string }[] {
	return Array.from( text.matchAll( botMentionPattern ), ( [ , name, id ] ) => ( { id, name } ) );
}
