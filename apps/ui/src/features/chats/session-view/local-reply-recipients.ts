import { getMentions } from '@studio/agent/protocol/bot-mention';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import type { ChatMemberPolicies } from '@studio/common/sites/organization-bots';
import type { SessionEntry } from '@/data/core';

export function lastMessageHadNoBot( entries: SessionEntry[] | undefined ) {
	const entry = entries?.at( -1 );
	return (
		!! entry &&
		isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) &&
		!! entry.data?.noBotAsked
	);
}

export function hasLocalResponder( entries: SessionEntry[] | undefined ) {
	for ( let index = ( entries?.length ?? 0 ) - 1; index >= 0; index-- ) {
		const entry = entries![ index ];
		if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) return false;
		if ( isStudioCustomEntryOfType( entry, 'studio.bot_turn' ) && entry.data?.bot ) return true;
		if (
			entry.type === 'message' &&
			( entry.message.role === 'assistant' || entry.message.role === 'toolResult' )
		)
			return true;
	}
	return false;
}

export function localReplyRecipients(
	text: string,
	data:
		| {
				entries: SessionEntry[];
				summary: { threadOrigin?: { author: { type: string }; text: string } };
		  }
		| undefined,
	bots: { id: string; name: string }[],
	policies: ChatMemberPolicies,
	thread?: { id: string; text: string }
) {
	const mentions = getMentions( text );
	const ownPrompts =
		data?.entries.flatMap( ( entry ) =>
			isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) &&
			entry.data?.source === 'prompt' &&
			! entry.data.automation
				? [ entry.data ]
				: []
		) ?? [];
	const origin = data?.summary.threadOrigin;
	const last = thread
		? ownPrompts.find( ( prompt ) => prompt.inputId === thread.id )?.text
		: ownPrompts.reverse().find( ( prompt ) => getMentions( prompt.text ).length )?.text ??
		  ( origin?.author.type === 'person' ? origin.text : '' );
	const targets = mentions.length ? mentions : getMentions( last ?? '' );
	return targets.flatMap( ( target ) => {
		if ( target.type !== 'agent' ) return [];
		const bot = bots.find( ( bot ) => bot.id === target.id );
		const policy = policies[ target.id ]?.policy;
		return bot &&
			policy &&
			policy.respond !== 'never' &&
			( mentions.length || policy.continue === 'addressed' )
			? [ bot.name ]
			: [];
	} );
}
