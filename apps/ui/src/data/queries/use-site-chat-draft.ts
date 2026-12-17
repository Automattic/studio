import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { AiModelId } from '@/data/core';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { ProviderId, SiteAgent } from '@studio/providers';
import type { SiteAgentSelection } from '@studio/agent/protocol/sessions/types';

interface SiteChatDraft {
	model?: AiModelId;
	provider?: ProviderId;
	thinking?: ThinkingSetting;
	// Null selects Studio; an untouched draft defaults to the first site agent.
	siteAgent?: SiteAgentSelection | null;
	skipConfirmations?: boolean;
	sessionId?: string;
	pendingPrompt?: string;
}

const EMPTY_DRAFT: SiteChatDraft = {};

export function resolveDraftSiteAgent( agents: SiteAgent[] | undefined, draft: SiteChatDraft ) {
	if ( draft.siteAgent === null ) return;
	const agent = agents?.find( ( item ) => item.id === draft.siteAgent?.agentId ) ?? agents?.[ 0 ];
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
		initialData: EMPTY_DRAFT,
		gcTime: Infinity,
		meta: { persist: false },
	} );
	const update = useCallback(
		( patch: Partial< SiteChatDraft > ) =>
			queryClient.setQueryData< SiteChatDraft >( siteChatDraftKey( siteId ), ( draft ) => ( {
				...( draft ?? EMPTY_DRAFT ),
				...patch,
			} ) ),
		[ queryClient, siteId ]
	);
	return { draft: draft ?? EMPTY_DRAFT, update };
}
