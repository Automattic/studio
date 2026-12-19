import { getComposerDraft, saveComposerDraft } from '@/features/composer';
import { getSubmittedInputIds } from '@/data/agent-runs/store';
import { __ } from '@wordpress/i18n';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { getMotionDuration } from '@studio/ds/theme';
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
export function useSendSiteDraft( site: SiteDetails | undefined, centered: boolean ) {
	const siteId = site?.id;
	const connector = useConnector();
	const queryClient = useQueryClient();
	const router = useRouter();
	const { startRun, dispatchSession } = useAgentRunStore();
	const { update, get } = useSiteChatDraft( siteId );
	return useCallback(
		async (
			prompt: string,
			options: SendMessageOptions | undefined,
			provider: ProviderId,
			model: AiModelId,
			defaultThinking?: ThinkingSetting,
			resumeQueue = false
		) => {
			if ( ! siteId ) return;
			const pathname = router.state.location.pathname;
			const id = options?.turnId ?? crypto.randomUUID();
			const item = { ...options, id, prompt };
			const current = get();
			if (
				current.firstSend ||
				( current.failedPrompts?.length && ! current.failedPrompts.some( ( q ) => q.id === id ) )
			) {
				if ( current.firstSend?.id !== id )
					update( { failedPrompts: [ ...( current.failedPrompts ?? [] ), item ] } );
				return;
			}
			// Navigation remounts the composer. Let a fast session start alongside its transition.
			const transitionEnd = performance.now() + ( centered ? getMotionDuration( 'layout' ) : 0 );
			const draft = update( { pendingPrompt: options?.displayMessage ?? prompt, firstSend: item } );
			if ( ! draft ) return;
			const retain = () =>
				update( ( { failedPrompts = [] } ) => ( {
					failedPrompts: failedPrompts.some( ( q ) => q.id === id )
						? failedPrompts
						: [ item, ...failedPrompts ],
				} ) );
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
					retain();
					return;
				}
				const { id: sessionId } = session.summary;
				const submitted = getSubmittedInputIds( session.entries );
				if ( ! submitted.has( id ) ) {
					try {
						await startRun( sessionId, prompt, { ...options, turnId: id } );
					} catch {
						retain();
						return;
					}
				}
				const remaining =
					get().failedPrompts?.filter( ( q ) => q.id !== id && ! submitted.has( q.id ) ) ?? [];
				for ( const queued of remaining ) {
					dispatchSession( sessionId, { type: 'queue_append', prompt: queued } );
				}
				if ( remaining.length && draft.failedPrompts?.length && ! resumeQueue ) {
					dispatchSession( sessionId, { type: 'queue_pause', reason: 'user' } );
				}

				const delay = transitionEnd - performance.now();
				if ( delay > 0 ) await new Promise( ( resolve ) => setTimeout( resolve, delay ) );
				if ( router.state.location.pathname === pathname ) {
					const key = 'site:' + siteId;
					const next = getComposerDraft( key );
					if ( next.text || next.attachments.length || next.reply ) {
						saveComposerDraft( sessionId, next );
						saveComposerDraft( key, { text: '', attachments: [] } );
					}
					await router.navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
				}
				update( {
					sessionId: undefined,
					failedPrompts: undefined,
					thinking: undefined,
					siteAgent: undefined,
					skipConfirmations: undefined,
				} );
			} finally {
				update( { pendingPrompt: undefined, firstSend: undefined } );
			}
		},
		[
			centered,
			connector,
			queryClient,
			router,
			site,
			siteId,
			startRun,
			dispatchSession,
			update,
			get,
		]
	);
}
