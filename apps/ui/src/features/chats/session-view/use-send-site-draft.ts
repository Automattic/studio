import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';
import { useAgentRunStore } from '@/data/agent-runs/context';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { primeSessionQueryData, SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import type { SendMessageOptions } from '@/data/agent-runs/store';
import { isLiveSiteId } from '@/data/queries/use-live-sites';
import type { AiModelId, LoadedAiSession, SiteDetails } from '@/data/core';
import type { ProviderId } from '@studio/providers';

// A live site's chat works on it directly; a local site's is placed under it.
export function useSendSiteDraft( site: SiteDetails | undefined ) {
	const siteId = site?.id;
	const connector = useConnector();
	const queryClient = useQueryClient();
	const router = useRouter();
	const { startRun } = useAgentRunStore();
	const { draft, update } = useSiteChatDraft( siteId );
	return useCallback(
		async (
			prompt: string,
			options: SendMessageOptions | undefined,
			provider: ProviderId,
			model: AiModelId
		) => {
			if ( ! siteId ) return;
			const pathname = router.state.location.pathname;
			update( { pendingPrompt: options?.displayMessage ?? prompt } );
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
								  } )
								: connector.createSession( siteId ) )
						).id;
					update( { sessionId } );
					await connector.setSessionProvider( sessionId, provider, model );
					if ( draft.thinking ) {
						await connector.setSessionThinking( sessionId, model, draft.thinking );
					}
					session = await connector.getSession( sessionId );
					queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, sessionId ], session );
				} catch ( error ) {
					toast.error( error instanceof Error ? error.message : String( error ) );
					throw error;
				}
				const { id: sessionId } = session.summary;
				await startRun( sessionId, prompt, options );
				const current = queryClient.getQueryData< LoadedAiSession >( [
					...SESSIONS_QUERY_KEY,
					sessionId,
				] )?.summary;
				primeSessionQueryData( queryClient, {
					...( current ?? session.summary ),
					firstPrompt: current?.firstPrompt || options?.displayMessage || prompt,
					updatedAt: new Date().toISOString(),
				} );
				if ( router.state.location.pathname === pathname ) {
					await router.navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
				}
				update( { sessionId: undefined } );
			} finally {
				update( { pendingPrompt: undefined } );
			}
		},
		[
			connector,
			draft.sessionId,
			draft.thinking,
			queryClient,
			router,
			site,
			siteId,
			startRun,
			update,
		]
	);
}
