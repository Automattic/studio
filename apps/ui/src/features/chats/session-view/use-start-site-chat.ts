import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useCallback } from 'react';
import { useAgentRunStore } from '@/data/agent-runs/context';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { openNewSession, SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import type { AiModelId } from '@/data/core';
import type { NewChatOffer } from '@studio/agent/protocol/chat-artifacts';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { ProviderId } from '@studio/providers';

// Starts a chat on the offered site with the offer's first message, on the model of the chat
// that offered it, and opens it.
export function useStartSiteChat(
	provider: ProviderId,
	model: AiModelId,
	thinking?: ThinkingSetting
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const { startRun } = useAgentRunStore();
	return useCallback(
		async ( { siteId, prompt }: NewChatOffer ) => {
			try {
				const { id: sessionId } = await openNewSession( { connector, queryClient }, siteId );
				await connector.setSessionProvider( sessionId, provider, model );
				if ( thinking ) {
					await connector.setSessionThinking( sessionId, model, thinking );
				}
				queryClient.setQueryData(
					[ ...SESSIONS_QUERY_KEY, sessionId ],
					await connector.getSession( sessionId )
				);
				await startRun( sessionId, prompt );
				await navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
			} catch ( error ) {
				toast.error( __( 'Couldn’t start the chat' ), { description: getErrorMessage( error ) } );
			}
		},
		[ connector, queryClient, navigate, startRun, provider, model, thinking ]
	);
}
