// How the composer writes a mention of one of the site's bots: `@[Ledger](bot:ledger)`.
export const botMentionPattern = /@\[([^\]\n]{1,100})\]\(bot:([\w.-]+)\)/g;

/** The bot a message is for: the first it mentions. */
export function getMentionedBot( text: string ): { id: string; name: string } | undefined {
	const [ match ] = text.matchAll( botMentionPattern );
	return match && { id: match[ 2 ], name: match[ 1 ] };
}
