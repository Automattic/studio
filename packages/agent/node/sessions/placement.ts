import { updateSessionMetadata } from '@studio/common/lib/session-metadata';
import type { StudioChatArtifactData } from '@studio/agent/protocol/chat-artifacts';
import type { AiSessionSummary } from '@studio/agent/protocol/sessions/types';
import type { SessionPlacement } from '@studio/common/lib/config/schema';

/**
 * AI session "placement": the site a session created or owns, kept with the session's
 * metadata in the config file.
 */

export type AiSessionSitePlacement = SessionPlacement;
type LocalPlacement = Extract< SessionPlacement, { kind: 'site' } >;

export interface AiSessionPlacementUpdatedEvent {
	sessionId: string;
	placement: AiSessionSitePlacement;
}

export async function setAiSessionSitePlacement(
	sessionId: string,
	placement: Omit< LocalPlacement, 'kind' >
): Promise< AiSessionSitePlacement > {
	const nextPlacement: AiSessionSitePlacement = { kind: 'site', ...placement };
	await updateSessionMetadata( sessionId, { placement: nextPlacement } );
	return nextPlacement;
}

// A chat without a remote placement whose latest selected site is remote belongs to that
// site: chats the old per-chat Live switch moved there, and remote chats whose placement a
// build before remote placements dropped.
export function hydrateAiSessionSummaryWithPlacement(
	summary: AiSessionSummary,
	placement?: AiSessionSitePlacement
): AiSessionSummary {
	if ( placement?.kind !== 'remote' && summary.selectedRemoteSiteId ) {
		return {
			...summary,
			ownerSiteId: summary.selectedRemoteSiteId,
			ownerSitePath: undefined,
			ownerSiteName: summary.selectedSiteName,
		};
	}
	return {
		...summary,
		ownerSiteId: placement?.siteId,
		ownerSitePath: placement?.kind === 'site' ? placement.sitePath : undefined,
		ownerSiteName: placement?.siteName,
	};
}

// Extracts a created-site placement from a `chat.artifact` event, if the agent
// emitted a site-preview widget for a site it just created.
export function getCreatedSiteFromArtifact(
	artifact: StudioChatArtifactData
): Omit< LocalPlacement, 'kind' > | undefined {
	for ( const widget of artifact.widgets ) {
		if ( widget.type !== 'site-preview' ) {
			continue;
		}
		const { siteId, sitePath, siteName } = widget.widgetProps;
		if (
			typeof siteId === 'string' &&
			typeof sitePath === 'string' &&
			typeof siteName === 'string'
		) {
			return { siteId, sitePath, siteName };
		}
	}
	return undefined;
}
