import { __ } from '@wordpress/i18n';
import { toast } from '@/data/app-messages';
import { createStoredMap } from '@/lib/stored-map';
import type { QueuedPrompt } from '@/data/agent-runs/store';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { isLiveSiteId } from '@/data/queries/use-live-sites';
import type { AiModelId, SiteDetails } from '@/data/core';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { ProviderId, SiteAgent } from '@studio/providers';
import type { SiteAgentSelection } from '@studio/agent/protocol/sessions/types';

interface SiteChatDraft {
	model?: AiModelId;
	provider?: ProviderId;
	thinking?: ThinkingSetting;
	// Null selects Studio. An untouched draft defaults to a live site's first agent, and to Studio on
	// a local site.
	siteAgent?: SiteAgentSelection | null;
	skipConfirmations?: boolean;
	sessionId?: string;
	pendingPrompt?: string;
	firstSend?: QueuedPrompt;
	failedPrompts?: QueuedPrompt[];
}

const EMPTY_DRAFT: SiteChatDraft = {};

// Before a chat exists there is no session queue to write to. Persist only
// recoverable input, never a pending operation or an approval override.
const failedDrafts = createStoredMap<
	Pick<
		SiteChatDraft,
		'sessionId' | 'failedPrompts' | 'model' | 'provider' | 'siteAgent' | 'thinking'
	>
>( 'studio-ui-failed-site-draft:', {
	onWriteError: () =>
		toast.error( __( 'Couldn’t save the queue. Changes may be lost when you close the app.' ), {
			id: 'site-draft-save',
		} ),
} );

export function resolveDraftSiteAgent(
	site: Pick< SiteDetails, 'id' | 'agentsOnly' > | undefined,
	agents: SiteAgent[] | undefined,
	draft: SiteChatDraft
): SiteAgentSelection | undefined {
	if ( draft.siteAgent === null && ! site?.agentsOnly ) return;
	const isLive = isLiveSiteId( site?.id );
	// A stopped local site's agents may not be known; the pick still stands.
	if ( ! isLive && ! agents ) return draft.siteAgent ?? undefined;
	const agent =
		agents?.find( ( item ) => item.id === draft.siteAgent?.agentId ) ??
		( isLive ? agents?.[ 0 ] : undefined );
	if ( ! agent ) return;
	const pickedModel = draft.siteAgent?.agentId === agent.id ? draft.siteAgent.model : undefined;
	const model =
		agent.models?.find( ( item ) => item.id === pickedModel )?.id ??
		agent.models?.find( ( item ) => item.id === agent.defaultModel )?.id ??
		agent.models?.[ 0 ]?.id;
	return { agentId: agent.id, model };
}

export const siteChatDraftKey = ( siteId: string | undefined ) =>
	[ 'site-chat-draft', siteId ] as const;

export function useSiteChatDraft( siteId: string | undefined ) {
	const queryClient = useQueryClient();
	const { data: draft } = useQuery< SiteChatDraft >( {
		queryKey: siteChatDraftKey( siteId ),
		queryFn: skipToken,
		initialData: () => ( siteId && failedDrafts.get( siteId ) ) || EMPTY_DRAFT,
		gcTime: Infinity,
		meta: { persist: false },
	} );
	const get = useCallback(
		() => queryClient.getQueryData< SiteChatDraft >( siteChatDraftKey( siteId ) ) ?? EMPTY_DRAFT,
		[ queryClient, siteId ]
	);
	const update = useCallback(
		(
			patch: Partial< SiteChatDraft > | ( ( draft: SiteChatDraft ) => Partial< SiteChatDraft > )
		) => {
			const previous = get();
			const next = queryClient.setQueryData< SiteChatDraft >(
				siteChatDraftKey( siteId ),
				( draft = EMPTY_DRAFT ) => ( {
					...draft,
					...( typeof patch === 'function' ? patch( draft ) : patch ),
				} )
			);
			if (
				siteId &&
				next &&
				( next.failedPrompts !== previous.failedPrompts || next.sessionId !== previous.sessionId )
			) {
				const { sessionId, failedPrompts, model, provider, siteAgent, thinking } = next;
				if ( failedPrompts?.length )
					failedDrafts.set( siteId, {
						sessionId,
						failedPrompts,
						model,
						provider,
						siteAgent,
						thinking,
					} );
				else failedDrafts.delete( siteId );
			}
			return next;
		},
		[ queryClient, siteId, get ]
	);
	return { draft: draft ?? EMPTY_DRAFT, update, get };
}
