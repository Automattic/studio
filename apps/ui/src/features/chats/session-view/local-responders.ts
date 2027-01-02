import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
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
