import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { remoteSiteIdOf } from '@studio/agent/protocol/sessions/owner-site';
import type { SiteAgentSelection } from '@studio/agent/protocol/sessions/types';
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

// The latest choice for this site wins.
export function getSessionSiteAgent(
	entries: SessionEntry[],
	remoteSite: string
): ( { siteId: string } & SiteAgentSelection ) | undefined {
	for ( let index = entries.length - 1; index >= 0; index-- ) {
		const entry = entries[ index ];
		if (
			isStudioCustomEntryOfType( entry, 'studio.site_agent' ) &&
			entry.data?.siteId === remoteSite
		) {
			if ( 'studio' in entry.data && entry.data.studio === true ) return undefined;
			if ( 'agentId' in entry.data && entry.data.agentId ) return entry.data;
			// Early WordPress.com chats recorded the site but not its only agent's id.
			if ( remoteSite.startsWith( 'wpcom:' ) ) return { ...entry.data, agentId: 'site-agent' };
		}
	}
}
