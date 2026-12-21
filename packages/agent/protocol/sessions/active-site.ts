import { getChatMembers } from './chat-members';
import { siteAgentSelection } from '@studio/providers';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { remoteSiteIdOf } from '@studio/agent/protocol/sessions/owner-site';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface ResolvedActiveSite {
	id?: string;
	name: string;
	path: string;
	remoteSite?: string;
	url?: string;
}

// The most recent `studio.site_selected` wins. Used by the JSON adapter to
// hydrate `ui.activeSite` before dispatching a turn (no replay loop there).
export function resolveActiveSiteFromEntries(
	entries: SessionEntry[]
): ResolvedActiveSite | undefined {
	let state: ResolvedActiveSite | undefined;

	for ( const entry of entries ) {
		if ( ! isStudioCustomEntryOfType( entry, 'studio.site_selected' ) ) continue;
		const data = entry.data;
		if ( ! data ) continue;
		state = {
			id: data.siteId,
			name: data.siteName,
			path: data.sitePath,
			remoteSite: remoteSiteIdOf( data ),
			url: data.url,
		};
	}

	return state;
}

export function getSessionSiteAgent( entries: SessionEntry[], remoteSite: string ) {
	for ( const member of getChatMembers( entries, remoteSite ) ) {
		if ( member.kind === 'agent' ) {
			const selection = siteAgentSelection( member, remoteSite );
			if ( selection ) return selection;
		}
	}
}
