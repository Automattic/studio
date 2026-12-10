import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { AiModelId } from '@/data/core';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { ProviderId } from '@studio/providers';

interface SiteChatDraft {
	model?: AiModelId;
	provider?: ProviderId;
	thinking?: ThinkingSetting;
	// On a live site with its own agent, false when the chat is to talk to Studio's.
	siteAgent?: boolean;
	sessionId?: string;
	pendingPrompt?: string;
}

const EMPTY_DRAFT: SiteChatDraft = {};

export function useSiteChatDraft( siteId: string | undefined ) {
	const queryClient = useQueryClient();
	const { data: draft } = useQuery< SiteChatDraft >( {
		queryKey: [ 'site-chat-draft', siteId ],
		queryFn: skipToken,
		initialData: EMPTY_DRAFT,
		gcTime: Infinity,
		meta: { persist: false },
	} );
	const update = useCallback(
		( patch: Partial< SiteChatDraft > ) =>
			queryClient.setQueryData< SiteChatDraft >( [ 'site-chat-draft', siteId ], ( draft ) => ( {
				...( draft ?? EMPTY_DRAFT ),
				...patch,
			} ) ),
		[ queryClient, siteId ]
	);
	return { draft: draft ?? EMPTY_DRAFT, update };
}
