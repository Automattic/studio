import { botMentionPattern } from '@studio/agent/protocol/bot-mention';
import { __ } from '@wordpress/i18n';
import type { AiSessionSummary } from '@studio/agent/protocol/sessions/types';

export function getSessionTitle( session: AiSessionSummary ): string {
	const title =
		session.title?.trim() ||
		displayChatMentions( session.firstPrompt?.trim() ?? '' ) ||
		__( 'New chat' );
	return title.charAt( 0 ).toLocaleUpperCase() + title.slice( 1 );
}

// Bound each scan to the title length written by the composer, even for unfinished mentions.
export const chatMentionPattern = /@\[([^\]\n]{1,100})\]\(chat:([\w-]+)\)/g;
export function displayChatMentions( text: string ) {
	return text.replace( chatMentionPattern, '@$1' ).replace( botMentionPattern, '@$1' );
}
