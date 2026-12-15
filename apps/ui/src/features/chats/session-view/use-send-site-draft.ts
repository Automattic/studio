import { __ } from '@wordpress/i18n';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';
import { useAgentRunStore } from '@/data/agent-runs/context';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { resolveDraftSiteAgent, useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import type { SendMessageOptions } from '@/data/agent-runs/store';
import { isLiveSiteId } from '@/data/queries/use-live-sites';
import type { AiModelId, LoadedAiSession, SiteDetails } from '@/data/core';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';
import type { ProviderId } from '@studio/providers';

// A live site's chat works on it directly; a local site's is placed under it.
export function useSendSiteDraft( site: SiteDetails | undefined ) {
	const siteId = site?.id;
	const connector = useConnector();
	const queryClient = useQueryClient();
	const router = useRouter();
	const { startRun } = useAgentRunStore();
	const { update } = useSiteChatDraft( siteId );
	return useCallback(
		async (
			prompt: string,
			options: SendMessageOptions | undefined,
			provider: ProviderId,
			model: AiModelId,
			defaultThinking?: ThinkingSetting
		) => {
			if ( ! siteId ) return;
			const pathname = router.state.location.pathname;
			const draft = update( { pendingPrompt: options?.displayMessage ?? prompt } );
			if ( ! draft ) return;
			const thinking = draft.thinking ?? defaultThinking;
			const siteAgent = resolveDraftSiteAgent( site?.agents, draft );
			try {
				let session: LoadedAiSession;
				try {
					const sessionId =
						draft.sessionId ??
						(
							await ( isLiveSiteId( siteId )
								? connector.createSession( undefined, {
										id: siteId,
										name: site!.name,
										url: site!.url ?? '',
										...( siteAgent ? { siteAgent } : {} ),
								  } )
								: connector.createSession( siteId ) )
						).id;
					update( { sessionId } );
					await connector.setSessionProvider( sessionId, provider, model );
					if ( thinking ) {
						await connector.setSessionThinking( sessionId, model, thinking );
					}
					if ( draft.skipConfirmations !== undefined ) {
						await connector.updateSessionMetadata( sessionId, {
							skipConfirmations: draft.skipConfirmations,
						} );
					}
					session = await connector.getSession( sessionId );
					queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, sessionId ], session );
				} catch ( error ) {
					toast.error( __( 'Couldn’t start the chat' ), { description: getErrorMessage( error ) } );
					throw error;
				}
				const { id: sessionId } = session.summary;
				await startRun( sessionId, prompt, options );
				if ( router.state.location.pathname === pathname ) {
					await router.navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
				}
				update( {
					sessionId: undefined,
					thinking: undefined,
					siteAgent: undefined,
					skipConfirmations: undefined,
				} );
			} finally {
				update( { pendingPrompt: undefined } );
			}
		},
		[ connector, queryClient, router, site, siteId, startRun, update ]
	);
}
