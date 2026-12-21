import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback } from 'react';
import { useAgentRunStore } from '@/data/agent-runs/context';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { openNewSession, SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { getSiteDisplayName } from '@/data/site-display-name';
import { useOpenSiteChat } from '@/data/use-open-site';
import type { AiModelId } from '@/data/core';
import type { NewChatOffer } from '@studio/agent/protocol/chat-artifacts';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { ProviderId } from '@studio/providers';

// Starts a chat on the offered site with the offer's first message, on the model of the chat
// that offered it.
export function useStartSiteChat(
	provider: ProviderId,
	model: AiModelId,
	thinking?: ThinkingSetting
) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const router = useRouter();
	const openSiteChat = useOpenSiteChat();
	const { startRun } = useAgentRunStore();
	return useCallback(
		async ( { siteId, siteName, prompt }: NewChatOffer ) => {
			const from = router.history.location;
			const focused = document.activeElement;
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
				const openChat = () => openSiteChat( siteId, sessionId );
				if ( router.history.location === from && document.activeElement === focused ) {
					await openChat();
					return;
				}
				// translators: %s is the site name.
				toast.success( sprintf( __( 'New chat ready for %s' ), getSiteDisplayName( siteName ) ), {
					action: { label: __( 'Open chat' ), onClick: openChat },
				} );
			} catch ( error ) {
				toast.error( __( 'Couldn’t start the chat' ), { description: getErrorMessage( error ) } );
			}
		},
		[ connector, queryClient, router, openSiteChat, startRun, provider, model, thinking ]
	);
}
