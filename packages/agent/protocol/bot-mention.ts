import type { Mention } from '@studio/providers';

// How the composer writes a mention of a bot, `@[Ledger](bot:ledger)`, or of a person,
// `@[Dana](user:5)`.
export const mentionPattern = /@\[([^\]\n]{1,100})\]\((bot|user):([\w.-]+)\)/g;

/** The people and bots a message mentions, in order. */
export function getMentions( text: string ): Mention[] {
	return Array.from( text.matchAll( mentionPattern ), ( [ , , type, id ] ) => ( {
		type: type === 'user' ? 'user' : 'agent',
		id,
	} ) );
}
