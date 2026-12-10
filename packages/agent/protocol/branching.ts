import { isStudioCustomEntryOfType } from './sessions/entry-types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export function getBranchOrigin( entries: SessionEntry[] ) {
	for ( let index = entries.length - 1; index >= 0; index -= 1 ) {
		const entry = entries[ index ];
		if (
			isStudioCustomEntryOfType( entry, 'studio.branch_origin' ) &&
			typeof entry.data?.sessionId === 'string' &&
			entry.data.sessionId &&
			typeof entry.data?.entryId === 'string' &&
			entry.data.entryId
		)
			return entry;
	}
}

export function getCompletedTurnBoundary(
	entries: SessionEntry[],
	entryId: string
): string | undefined {
	const index = entries.findIndex(
		( entry ) =>
			entry.id === entryId ||
			( isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) &&
				entry.data &&
				'inputId' in entry.data &&
				entry.data.inputId === entryId )
	);
	if ( index < 0 ) return;
	for ( let i = index; i < entries.length; i++ ) {
		const entry = entries[ i ];
		if (
			i > index &&
			isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) &&
			entry.data?.source === 'prompt'
		)
			return;
		if ( isStudioCustomEntryOfType( entry, 'studio.turn_closed' ) ) return entry.id;
	}
}
