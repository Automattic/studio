import { gallerySubmission, pendingGalleryEdit } from './conversation/image-gallery/versions';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { getBranchOrigin, getCompletedTurnBoundary } from '@studio/agent/protocol/branching';
import { findAiModel } from '@studio/providers';
import { useQueryClient } from '@tanstack/react-query';
import {
	getEffectiveSessionProvider,
	offersSessionModel,
	resolveSessionModelForProvider,
	resolveSessionThinking,
} from '@studio/agent/protocol/sessions/model';
import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import { canUsePaidAiModels } from '@studio/common/lib/studio-assistant-quota';
import { Button, IconButton, Spinner, VisuallyHidden } from '@studio/ds';
import { getRemoteEditNotice, getSiteType, siteIcons } from '@/data/site-environment';
import { ArrowDownIcon } from '@studio/ds/icons';
import { getMotionDuration } from '@studio/ds/theme';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { createPortal } from 'react-dom';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type ReactNode,
} from 'react';
import { toComposerSendAttachments } from '@/data/use-composer-attachments';
import { useConnectLiveSite } from '@/data/live-site-connection';
import { useAgentRun } from '@/data/agent-runs/use-agent-run';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	hasConnectedProvider,
	modelSupportsImages,
	useAiSettings,
} from '@/data/queries/use-ai-settings';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useIsOutOfAiCredits } from '@/data/queries/use-is-out-of-ai-credits';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { getSessionSiteAgent } from '@studio/agent/protocol/sessions/active-site';
import { isLiveSiteId, useSiteExists, useWorkspaceSites } from '@/data/queries/use-live-sites';
import {
	SESSIONS_QUERY_KEY,
	useSession,
	useSessions,
	useSetSessionThinking,
} from '@/data/queries/use-sessions';
import { resolveDraftSiteAgent, useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useChatConfirmationCommand } from '@/data/queries/use-chat-confirmation-command';
import {
	isSiteIncomplete,
	useIsSiteBusy,
	useIsSiteStarting,
	useIsSiteStopping,
	useStartSite,
	useStopSiteAction,
} from '@/data/queries/use-sites';
import { pinnedModelEffort, useUserPreferences } from '@/data/queries/use-user-preferences';
import { useOpenSettings } from '@/data/use-open-settings';
import { SessionUIProvider, useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { useStartSiteWithChat } from '@/data/use-start-site-with-chat';
import {
	getSiteAnnotations,
	hasAnnotationContent,
	removeAnnotations,
	setAnnotating,
	stageAnnotations,
	subscribeAnnotationSend,
	annotationSubmission,
} from '@/features/annotations';
import {
	formatComposerTextQuote,
	watchComposerTextQuote,
} from '@/features/chats/composer-text-quote';
import {
	Composer,
	ComposerSkeleton,
	pendingComposerDraftSlot,
	useComposerNotice,
	type ComposerHandle,
} from '@/features/composer';
import { getSiteDisplayName } from '@/data/site-display-name';
import { PreviewParticles, StoppedSitePreview } from '@/features/sites';
import type { QueuedPrompt } from '@/data/agent-runs/store';
import { pendingPreviewChat } from '../pending-preview-chat';
import { Conversation, PendingTurn } from './conversation';
import { QueuedPrompts } from './queued-prompts';
import { getQueuedPromptDraft, updateQueuedPromptDraft } from './queued-prompts/edit-prompt';
import { useGalleryComposer } from './conversation/image-gallery/composer-context';
import { SessionFrame } from './session-frame';
import { RoutedConversation } from '../site-conversation/routed-conversation';
import type { SiteConversation } from '@studio/providers';
import { SessionHeader } from './session-header';
import styles from './style.module.css';
import { useAnchoredScroll } from './use-anchored-scroll';
import { useMarkChatRead } from './use-mark-chat-read';
import { useSendSiteDraft } from './use-send-site-draft';
import { useStartSiteChat } from './use-start-site-chat';
import { useSessionCommands } from './use-session-commands';
import { useMessageNavigation } from './use-message-navigation';

interface SessionViewProps {
	messageId?: string;
	sessionId?: string;
	siteId?: string;
	headerStart?: ReactNode;
	hideHeader?: boolean;
	panelVisible?: boolean;
}

export function SessionView( props: SessionViewProps ) {
	const connector = useConnector();
	const sites = useWorkspaceSites();
	const { data } = useSession( props.sessionId );
	const site = props.sessionId
		? findAiSessionOwnerSite( sites, data?.summary )
		: sites?.find( ( item ) => item.id === props.siteId );
	const siteAgent = data && site && getSessionSiteAgent( data.entries, site.id );
	if (
		connector.capabilities.siteConversations &&
		connector.sendSiteConversationMessage &&
		connector.getSiteConversation &&
		site &&
		( props.sessionId ? siteAgent : isLiveSiteId( site.id ) && site.agents?.length )
	) {
		const initialMessages: SiteConversation[ 'messages' ] = ( data?.entries ?? [] ).flatMap(
			( entry ) =>
				isStudioCustomEntryOfType( entry, 'studio.site_conversation_message' ) && entry.data
					? [ { ...entry.data, id: entry.id } ]
					: []
		);
		return (
			<RoutedConversation
				key={ props.sessionId ?? site.id }
				site={ site }
				session={ data?.summary }
				contextId={
					data?.summary.siteAgentContextId ??
					( initialMessages.length ? data?.summary.id : undefined )
				}
				initialMessages={ initialMessages }
				headerStart={ props.headerStart }
				hideHeader={ props.hideHeader }
			/>
		);
	}
	return (
		<SessionUIProvider>
			<SessionViewContent { ...props } />
		</SessionUIProvider>
	);
}

function SessionViewContent( {
	messageId,
	sessionId,
	siteId,
	headerStart,
	hideHeader,
	panelVisible = false,
}: SessionViewProps ) {
	const queryClient = useQueryClient();
	const [ branching, setBranching ] = useState( false );
	const connector = useConnector();
	const draftKey = sessionId ?? `site:${ siteId }`;
	const { draft, update: updateDraft } = useSiteChatDraft( siteId );
	const navigate = useNavigate();
	const { data, isLoading, error, refetch } = useSession( sessionId );
	const sites = useWorkspaceSites();
	const { data: sessions } = useSessions();
	const branchReference = data && getBranchOrigin( data.entries )?.data;
	const branchSource = sessions?.find( ( session ) => session.id === branchReference?.sessionId );
	const sessionSummary = data?.summary ?? sessions?.find( ( session ) => session.id === sessionId );
	const { command: confirmationCommand, saving: savingConfirmations } = useChatConfirmationCommand(
		sessionSummary,
		sessionId ? undefined : siteId
	);
	const ownerSite = sessionId
		? findAiSessionOwnerSite( sites, sessionSummary )
		: sites?.find( ( site ) => site.id === siteId );
	const siteExists = useSiteExists( siteId );
	useEffect( () => {
		if ( ! sessionId && siteExists === false ) {
			void navigate( { to: '/leave', search: true } );
		}
	}, [ navigate, sessionId, siteExists ] );
	const effectiveEnvironment = isLiveSiteId( ownerSite?.id ) ? 'live' : 'local';
	const agents = effectiveEnvironment === 'live' ? ownerSite?.agents : undefined;
	const recordedSiteAgent =
		data && sessionSummary?.ownerSiteId
			? getSessionSiteAgent( data.entries, sessionSummary.ownerSiteId )
			: undefined;
	const siteAgent = sessionId ? recordedSiteAgent : resolveDraftSiteAgent( agents, draft );
	const canChooseAgent = ! sessionId && ! draft.sessionId;
	const changeSiteModel =
		sessionId && siteAgent && connector.setSessionSiteAgentModel
			? async ( model: string ) => {
					try {
						await connector.setSessionSiteAgentModel?.( sessionId, model );
						await queryClient.invalidateQueries( {
							queryKey: [ ...SESSIONS_QUERY_KEY, sessionId ],
						} );
					} catch ( error ) {
						toast.error( __( 'Couldn’t switch the model' ), {
							description: getErrorMessage( error ),
						} );
					}
			  }
			: undefined;
	const {
		isRunning,
		hasActiveRun,
		isInterrupting,
		startedAt,
		pendingQuestions,
		pendingAnswers,
		queuedPrompts,
		sendingPrompt,
		sendWhileWaitingForAnswer,
		sendMessage: sendSessionMessage,
		interrupt,
		answerQuestion,
		clearQuestionAnswer,
		removeQueuedPrompt,
		queuePauseReason,
		steeringAvailable,
		resumeQueue,
		updateQueuedPrompt,
		editingQueuedPromptId,
		editQueuedPrompt,
		finishEditingQueuedPrompt,
		reorderQueuedPrompts,
		sendQueuedPrompt,
	} = useAgentRun( sessionId );
	const {
		data: quota,
		isLoading: isQuotaPending,
		isFetched: isQuotaFetched,
	} = useStudioAssistantQuota();
	const { data: authUser } = useAuthUser();
	// Refetching a failed check (opening the model picker does) puts the query
	// back to pending; only the first check holds the chat back.
	const isQuotaLoading = ! siteAgent && isQuotaPending && ! isQuotaFetched;
	const { data: aiSettings } = useAiSettings();
	const sessionProvider =
		( ! sessionId && draft.provider ) ||
		getEffectiveSessionProvider( data?.entries ?? [], aiSettings );
	const isWpcom = ! siteAgent && sessionProvider === 'wpcom';
	const studioNotice = useComposerNotice( sessionProvider, ownerSite );
	const notice = siteAgent ? undefined : studioNotice;
	// A fresh wpcom session defaults to balanced when the paid tiers are
	// unlocked, fast otherwise.
	const defaultModel = useMemo(
		() =>
			resolveSessionModelForProvider( data?.entries ?? [], sessionProvider, {
				canUsePaidModels: canUsePaidAiModels( quota, authUser?.email ),
				account: aiSettings?.accounts[ sessionProvider ],
			} ),
		[ data?.entries, sessionProvider, quota, authUser?.email, aiSettings ]
	);
	const draftModel =
		! sessionId &&
		draft.model &&
		offersSessionModel( sessionProvider, draft.model, aiSettings?.accounts[ sessionProvider ] )
			? draft.model
			: undefined;
	const currentModel = draftModel || defaultModel;
	const { data: preferences } = useUserPreferences();
	const pinnedThinking = pinnedModelEffort( preferences, sessionProvider, currentModel );
	const previewRequest = useSyncExternalStore(
		pendingPreviewChat.subscribe,
		pendingPreviewChat.getSnapshot
	);
	const incoming = ! sessionId && previewRequest?.siteId === siteId ? previewRequest : null;
	const isEmpty = useMemo(
		() =>
			! ( data?.entries ?? [] ).some(
				( entry ) =>
					entry.type === 'custom' &&
					( entry.customType === 'studio.user_prompt' ||
						entry.customType === 'studio.site_conversation_message' )
			),
		[ data?.entries ]
	);
	const startOfferedChat = useStartSiteChat( sessionProvider, currentModel, pinnedThinking );
	const pendingQuestionTexts = useMemo(
		() => new Set( pendingQuestions.map( ( q ) => q.question ) ),
		[ pendingQuestions ]
	);
	const waitingForAnswer = pendingQuestions.length > 0;
	const composerBusy = hasActiveRun || waitingForAnswer;
	const firstSend = ! sessionId ? draft.firstSend : undefined;
	const failed = ! sessionId ? draft.failedPrompts : undefined;
	const pendingSteers = useMemo(
		() =>
			hasActiveRun && queuePauseReason !== 'error'
				? queuedPrompts.filter( ( item ) => item.pendingDelivery )
				: [],
		[ hasActiveRun, queuePauseReason, queuedPrompts ]
	);
	const visibleQueuedPrompts = failed?.length
		? failed.filter( ( item ) => item.id !== firstSend?.id )
		: pendingSteers.length || sendingPrompt
		? queuedPrompts.filter(
				( item ) =>
					item.id !== sendingPrompt?.id && ( ! pendingSteers.length || ! item.pendingDelivery )
		  )
		: queuedPrompts;
	const showEmpty =
		isEmpty && ! visibleQueuedPrompts.length && ! sendingPrompt && ! firstSend && ! incoming;
	const centered = showEmpty && ! panelVisible && ! data?.entries.length;
	const sendDraft = useSendSiteDraft( ownerSite, centered );
	const sendMessage = useCallback(
		( prompt: string, options?: Parameters< typeof sendSessionMessage >[ 1 ] ) =>
			sessionId
				? sendSessionMessage( prompt, options )
				: sendDraft( prompt, options, sessionProvider, currentModel, pinnedThinking ),
		[ sessionId, sendSessionMessage, sendDraft, sessionProvider, currentModel, pinnedThinking ]
	);
	const [ editingFirstId, setEditingFirstId ] = useState< string >();
	const retryFirst = ( item: QueuedPrompt, resume = false ) => {
		if ( ! firstSend && ! editingFirstId )
			void sendDraft(
				item.prompt,
				{ ...item, turnId: item.id },
				sessionProvider,
				currentModel,
				pinnedThinking,
				resume
			);
	};
	const retrying = !! failed?.length || queuePauseReason === 'error';
	const resumeQueueAction =
		failed?.length && ! firstSend && ! editingFirstId
			? { label: __( 'Retry queue' ), onClick: () => retryFirst( failed[ 0 ], true ) }
			: ! composerBusy && queuedPrompts.length && queuePauseReason
			? { label: retrying ? __( 'Retry queue' ) : __( 'Resume queue' ), onClick: resumeQueue }
			: undefined;
	// Which question the user chose to answer in their own words. Derived, so a
	// stale prompt can't outlive the batch it belongs to.
	const [ armedFreeFormQuestion, setArmedFreeFormQuestion ] = useState< string | null >( null );
	const freeFormQuestion =
		armedFreeFormQuestion && pendingQuestionTexts.has( armedFreeFormQuestion )
			? armedFreeFormQuestion
			: null;
	// The scroller only exists in the loaded frame, which can mount well after
	// the session data arrives (a cold start serves the session from the
	// persisted cache while the quota check is still pending). Keeping the node
	// in state lets the scroll effects re-run when it appears; a ref can't.
	const [ scrollNode, setScrollNode ] = useState< HTMLDivElement | null >( null );
	const composerRef = useRef< ComposerHandle >( null );
	const canSendImages =
		!! siteAgent || modelSupportsImages( aiSettings, sessionProvider, currentModel ) !== false;
	const { dock, target: gallery } = useGalleryComposer( canSendImages );

	const localPhoto =
		connector.capabilities.localMachine && effectiveEnvironment === 'local'
			? gallery?.image
			: undefined;
	const editingPhoto =
		localPhoto?.entryId &&
		hasActiveRun &&
		pendingGalleryEdit( data?.entries ) === localPhoto.entryId;
	const { openMessage, revealMessage } = useMessageNavigation( {
		messageId,
		sessionId,
		scrollNode,
		loaded: !! data,
	} );
	const router = useRouter();
	useEffect( () => {
		if ( sessionId ) return;
		return router.subscribe( 'onResolved', ( { pathChanged, hrefChanged } ) => {
			if ( ! pathChanged && hrefChanged ) return;
			if ( router.state.location.pathname === `/sites/${ siteId }/new` ) {
				composerRef.current?.focus();
			}
		} );
	}, [ router, sessionId, siteId ] );
	useEffect(
		() =>
			watchComposerTextQuote( ( text, reply ) => {
				if ( reply ) {
					if ( reply.sessionId !== sessionId || ! connector.capabilities.messageReplies ) return;
					setArmedFreeFormQuestion( null );
					composerRef.current?.setReply( reply );
					return;
				}
				composerRef.current?.appendDraft( formatComposerTextQuote( text ) );
			} ),
		[ sessionId, connector ]
	);
	const chooseFreeFormAnswer = useCallback(
		( question: string ) => {
			// Retract any option already picked for this question: the typed reply
			// replaces it, and leaving it in place would dispatch the stale pick.
			clearQuestionAnswer( question );
			setArmedFreeFormQuestion( question );
			composerRef.current?.focus();
		},
		[ clearQuestionAnswer ]
	);
	// Picking a listed option supersedes an armed free-form reply for that same
	// question. Answering a *different* one leaves the arming alone, and
	// arming again after picking still works, so a pick stays changeable.
	const answerQuestionFromOption = useCallback(
		( question: string, label: string ) => {
			setArmedFreeFormQuestion( ( armed ) => ( armed === question ? null : armed ) );
			answerQuestion( question, label );
		},
		[ answerQuestion ]
	);
	// The visible question follows the batch's navigation independently of
	// whether the composer is armed for a free-form answer.
	const [ shownQuestion, setShownQuestion ] = useState< string | null >( null );
	const targetQuestion =
		( shownQuestion && pendingQuestionTexts.has( shownQuestion ) ? shownQuestion : null ) ??
		pendingQuestions.find( ( q ) => typeof pendingAnswers[ q.question ] !== 'string' )?.question ??
		null;
	const answerTargetQuestion = useCallback(
		( answer: string ) => {
			if ( ! targetQuestion ) {
				return;
			}
			setArmedFreeFormQuestion( null );
			answerQuestion( targetQuestion, answer );
			const index = pendingQuestions.findIndex( ( q ) => q.question === targetQuestion );
			setShownQuestion( pendingQuestions[ index + 1 ]?.question ?? null );
		},
		[ answerQuestion, targetQuestion, pendingQuestions ]
	);
	const scrollContent = useMemo(
		() => [ data, sendingPrompt, firstSend, queuedPrompts ],
		[ data, sendingPrompt, firstSend, queuedPrompts ]
	);
	const { isScrolledAway, scrollToLatest, prepareSend } = useAnchoredScroll( {
		scrollNode,
		sessionId: draftKey,
		content: scrollContent,
		paused: waitingForAnswer,
	} );
	useSessionCommands( sessionId );
	const canTogglePreview = !! ownerSite && effectiveEnvironment === 'local';
	const annotationSiteId = canTogglePreview ? ownerSite.id : undefined;

	const switchSession = useCallback(
		( nextSessionId: string ) =>
			void navigate( {
				to: '/sessions/$sessionId',
				params: { sessionId: nextSessionId },
			} ),
		[ navigate ]
	);

	const isOutOfCredits = useIsOutOfAiCredits() && isWpcom;
	useMarkChatRead( sessionId, data?.summary, hasActiveRun );
	// Studio Code works on the site's server; a site's own agent needs no connection from here.
	const liveRemoteSite =
		effectiveEnvironment === 'live' && ! siteAgent && ! ownerSite?.liveIssue
			? ownerSite?.id
			: undefined;
	useConnectLiveSite( liveRemoteSite, hasActiveRun );

	const [ frameNode, setFrameNode ] = useState< HTMLDivElement | null >( null );
	const { mutate: startSite } = useStartSite();
	const { mutate: startSitePreview } = useStartSiteWithChat();
	const stopSite = useStopSiteAction();
	const isSiteStarting = useIsSiteStarting( ownerSite?.id );
	const isSiteStopping = useIsSiteStopping( ownerSite?.id );
	const preview = useOptionalSessionPreviewUI();
	const revealingSiteId = preview?.revealingSiteId;
	const openSettings = useOpenSettings();
	const beginAnnotating = () => {
		if ( ! ownerSite || ! preview ) return;
		if ( ! hasConnectedProvider( aiSettings ) ) {
			openSettings( 'providers', undefined, 'ai-providers', {
				intent: 'build',
				scope: ownerSite.id,
			} );
			return;
		}
		preview.setSite( ownerSite.id );
		preview.setOpen( true, { siteId: ownerSite.id } );
		preview.setChatHidden( false, ownerSite.id );
		setAnnotating( ownerSite.id, true );
		if ( ! ownerSite.running ) {
			startSitePreview( ownerSite.id, {
				onError: () => setAnnotating( ownerSite.id, false ),
			} );
		}
	};
	const siteLoading =
		! isSiteStopping && ( isSiteStarting || ( !! ownerSite && revealingSiteId === ownerSite.id ) );
	const showStoppedPreview =
		!! ownerSite && ( ! ownerSite.running || isSiteStopping ) && ! isSiteStarting;
	const isSiteBusy = useIsSiteBusy( ownerSite );
	const canAutoStart = !! ownerSite && effectiveEnvironment === 'local';
	const { mutate: setThinking } = useSetSessionThinking( sessionId ?? '' );
	const thinking = sessionId
		? resolveSessionThinking( data?.entries ?? [], currentModel )
		: draft.thinking ?? pinnedThinking;
	const sendWithAutoStart = useCallback(
		( prompt: string, attachments?: Parameters< typeof sendMessage >[ 1 ] ) => {
			setArmedFreeFormQuestion( null );
			if (
				canAutoStart &&
				preferences?.autoStartSiteOnChat &&
				! ownerSite.running &&
				! isSiteBusy &&
				! isSiteIncomplete( ownerSite )
			) {
				startSite( ownerSite.id );
			}
			const id = crypto.randomUUID();
			prepareSend( id );
			const payload =
				localPhoto && attachments ? gallerySubmission( attachments, localPhoto ) : attachments;
			return sendMessage( prompt, { ...payload, turnId: id } );
		},
		[
			canAutoStart,
			isSiteBusy,
			ownerSite,
			preferences,
			sendMessage,
			startSite,
			prepareSend,
			localPhoto,
		]
	);
	const composerPlaceholder = ownerSite
		? sprintf(
				isSiteStarting
					? /* translators: %s: site name. */ __( 'Starting %s' )
					: /* translators: %s: site name. */ __( 'Work with %s' ),
				getSiteDisplayName( ownerSite.name )
		  )
		: undefined;

	const SiteIcon = siteIcons[ getSiteType( ownerSite?.liveRemote?.site ) ];
	const [ dismissedNoticeKey, setDismissedNoticeKey ] = useState< string >();
	const remoteEditNotice =
		showEmpty && dismissedNoticeKey !== draftKey && effectiveEnvironment === 'live'
			? getRemoteEditNotice( ownerSite?.liveRemote?.site, connector.capabilities.localMachine )
			: undefined;
	// The empty state fades out under the first prompt, then unmounts.
	const [ emptySessionId, setEmptySessionId ] = useState( showEmpty ? draftKey : null );
	if ( showEmpty && emptySessionId !== draftKey ) {
		setEmptySessionId( draftKey );
	}
	useEffect( () => {
		if ( showEmpty || emptySessionId === null ) return;
		const timeoutId = window.setTimeout(
			() => setEmptySessionId( null ),
			getMotionDuration( 'layout' )
		);
		return () => window.clearTimeout( timeoutId );
	}, [ showEmpty, emptySessionId ] );
	const isChatReady =
		( !! data || ( ! sessionId && !! ownerSite ) ) &&
		! isQuotaLoading &&
		! notice &&
		! isOutOfCredits;
	useEffect( () => {
		const request = pendingPreviewChat.getSnapshot();
		if (
			! request ||
			sessionId ||
			request.siteId !== ownerSite?.id ||
			isQuotaLoading ||
			! aiSettings ||
			! authUser
		) {
			return;
		}
		pendingPreviewChat.clear( request );
		const restore = () =>
			pendingComposerDraftSlot.set( {
				draftKey,
				text: request.prompt,
				attachments: request.attachments,
			} );
		const hasImages = request.attachments?.some( ( item ) => item.kind === 'image' );
		if (
			! isChatReady ||
			composerBusy ||
			siteAgent ||
			( hasImages && findAiModel( currentModel )?.model.supportsImages === false )
		) {
			restore();
			return;
		}
		void sendMessage(
			request.prompt,
			toComposerSendAttachments( request.attachments ?? [] )
		).catch( restore );
	}, [
		sessionId,
		ownerSite,
		aiSettings,
		authUser,
		isQuotaLoading,
		draftKey,
		isChatReady,
		composerBusy,
		currentModel,
		siteAgent,
		sendMessage,
	] );
	const sendingQuestionReplies = useRef( new Set< string >() );
	const replyToMessage = useCallback(
		( entryId: string, text: string, imageId?: string ) => {
			if ( ! sessionId ) return;
			const selected = window.getSelection();
			const host =
				selected?.anchorNode?.parentElement?.closest< HTMLElement >( '[data-message-id]' );
			const excerpt =
				host?.dataset.messageId === entryId && host.contains( selected?.focusNode ?? null )
					? selected?.toString().trim()
					: undefined;
			composerRef.current?.setReply(
				imageId && ! excerpt
					? { sessionId, entryId: imageId, excerpt: __( 'Sent an image' ) }
					: { sessionId, entryId, excerpt: ( excerpt || text ).slice( 0, 4000 ) }
			);
		},
		[ sessionId ]
	);
	const replyToQuestion = useCallback(
		( entryId: string, question: string, answer: string, action: 'draft' | 'send' ) => {
			if ( ! sessionId ) return;
			const reply = { sessionId, entryId, excerpt: question.slice( 0, 4000 ) };
			if ( action === 'draft' ) {
				if ( answer ) setArmedFreeFormQuestion( null );
				composerRef.current?.setReplyDraft( reply, answer );
				return;
			}
			if ( ! answer || sendingQuestionReplies.current.has( entryId ) ) return;
			sendingQuestionReplies.current.add( entryId );
			void sendWithAutoStart( answer, { reply } )
				.catch( () => undefined )
				.finally( () => sendingQuestionReplies.current.delete( entryId ) );
		},
		[ sendWithAutoStart, sessionId ]
	);

	// Direct photo sends leave the website batch and composer draft intact.
	useEffect( () => {
		const scope = gallery?.scope;
		const image = gallery?.image;
		if ( ! scope || ! image || ! sessionId ) return;
		return subscribeAnnotationSend( scope, ( { noteIds } ) => {
			const note = getSiteAnnotations( scope ).notes.find(
				( item ) => noteIds?.includes( item.id )
			);
			if ( ! note || ! hasAnnotationContent( note ) ) return;
			try {
				const { prompt, options } = annotationSubmission( '', [], [ note ], image );
				const reply =
					image.entryId && connector.capabilities.messageReplies
						? { sessionId, entryId: image.entryId, excerpt: __( 'Sent an image' ) }
						: undefined;
				return sendWithAutoStart( prompt, { ...options, reply } )
					.then( () => removeAnnotations( scope, [ note.id ] ) )
					.catch( () => undefined );
			} catch ( error ) {
				toast.error( __( 'Couldn’t send the annotations' ), {
					description: getErrorMessage( error ),
				} );
			}
		} );
	}, [ gallery, sessionId, sendWithAutoStart, connector.capabilities.messageReplies ] );

	// Notes sent from the preview land in the composer, then go out with its
	// draft, or alone when they were sent directly. Direct sends join the queue
	// while the agent works.
	useEffect( () => {
		if ( ! isChatReady || ! annotationSiteId ) return;
		return subscribeAnnotationSend( annotationSiteId, ( { noteIds } ) => {
			if ( ! noteIds ) stageAnnotations( annotationSiteId );
			if ( composerBusy && ! noteIds ) return;
			if ( ! noteIds ) {
				return composerRef.current?.send();
			}
			const notes = getSiteAnnotations( annotationSiteId ).notes.filter(
				( note ) => noteIds.includes( note.id ) && hasAnnotationContent( note )
			);
			try {
				const { prompt, options } = annotationSubmission( '', [], notes );
				return sendMessage( prompt, options )
					.then( () => removeAnnotations( annotationSiteId, noteIds ) )
					.catch( () => undefined );
			} catch ( error ) {
				toast.error( __( 'Couldn’t send the annotations' ), {
					description: getErrorMessage( error ),
				} );
			}
		} );
	}, [ annotationSiteId, composerBusy, isChatReady, sendMessage ] );

	// The open session can vanish out from under this view — most commonly when
	// its site is deleted, which removes the transcript from disk. Bounce to the
	// root (the next available site); the skeleton below covers the redirect.
	const notFound = !! error && /session not found/i.test( error.message );
	useEffect( () => {
		if ( notFound ) {
			void navigate( { to: '/leave', search: true } );
		}
	}, [ notFound, navigate ] );

	// isQuotaLoading holds the composer back until the entitlement check
	// resolves, so the view settles once — gate or chat — with no composer
	// flash. Signed-out and failed quota queries report isLoading false.
	if ( error && ! data && ! notFound ) {
		return (
			<SessionFrame header={ hideHeader ? null : <div className={ styles.header } /> }>
				<div className={ styles.loadError } role="alert">
					<span>{ __( 'This chat could not load.' ) }</span>
					<Button onClick={ () => void refetch() }>{ __( 'Try again' ) }</Button>
				</div>
			</SessionFrame>
		);
	}

	if (
		( sessionId && ( isLoading || notFound || ! data ) ) ||
		( ! ownerSite && ! data ) ||
		( isQuotaLoading && ! incoming )
	) {
		// Match the loaded view's scroll area while the chat is loading.
		return (
			<SessionFrame
				header={ hideHeader ? null : <div className={ styles.header } /> }
				composer={
					<div className={ clsx( styles.column, styles.composerColumn ) }>
						<ComposerSkeleton />
					</div>
				}
			>
				{ incoming ? (
					<div data-chat-transcript className={ styles.startTranscript }>
						<PendingTurn
							prompt={ incoming.prompt }
							{ ...toComposerSendAttachments( incoming.attachments ?? [] ) }
						/>
					</div>
				) : (
					<div className={ styles.emptyState } />
				) }
			</SessionFrame>
		);
	}

	const showActivity = gallery ? !! editingPhoto : isScrolledAway;
	const activity = (
		<span className={ styles.scrollToLatestWrap }>
			<IconButton
				className={ styles.scrollToLatestButton }
				icon={
					<>
						<Spinner aria-hidden="true" className={ styles.jumpSpinner } />
						<ArrowDownIcon className={ styles.jumpArrow } />
					</>
				}
				label={ gallery ? __( 'Editing image…' ) : __( 'Jump to latest' ) }
				variant="neutral"
				shape="round"
				tooltip={ ! gallery }
				data-running={ !! gallery || isRunning || undefined }
				data-visible={ showActivity || undefined }
				inert={ !! gallery || ! showActivity }
				onClick={ gallery ? undefined : scrollToLatest }
			/>
			{ gallery && (
				<VisuallyHidden role="status">
					{ editingPhoto ? __( 'Editing image…' ) : '' }
				</VisuallyHidden>
			) }
		</span>
	);

	return (
		<SessionFrame
			session={ data?.summary }
			galleryDock={ dock }
			centered={ centered }
			scrollRef={ setScrollNode }
			rootRef={ setFrameNode }
			header={
				hideHeader ? null : (
					<SessionHeader
						start={ headerStart }
						siteName={ data?.summary.ownerSiteName }
						site={ ownerSite }
						live={ isLiveSiteId( sessionSummary?.ownerSiteId ) }
					/>
				)
			}
			composer={
				<div inert={ !! incoming } className={ clsx( styles.column, styles.composerColumn ) }>
					{ gallery ? createPortal( activity, gallery.node ) : activity }
					<Composer
						ref={ composerRef }
						contextImage={ gallery?.image }
						confirmationCommand={ confirmationCommand }
						savingConfirmations={ savingConfirmations }
						resumeQueueAction={ resumeQueueAction }
						queue={
							visibleQueuedPrompts.length ? (
								<QueuedPrompts
									prompts={ visibleQueuedPrompts }
									onRemove={
										failed?.length
											? ( id ) =>
													updateDraft( { failedPrompts: failed.filter( ( q ) => q.id !== id ) } )
											: removeQueuedPrompt
									}
									pauseReason={ failed?.length ? 'error' : queuePauseReason }
									hasPendingDelivery={ queuedPrompts.some( ( item ) => item.pendingDelivery ) }
									busy={ hasActiveRun || !! firstSend }
									steeringAvailable={ steeringAvailable }
									editingId={ editingFirstId ?? editingQueuedPromptId }
									locked={ !! firstSend || !! editingFirstId }
									onEdit={ ( item ) => {
										if ( ! composerRef.current ) return;
										if ( failed?.length ) setEditingFirstId( item.id );
										else editQueuedPrompt( item.id );
										composerRef.current.editDraft( {
											draft: getQueuedPromptDraft( item ),
											hasAnnotationComments: item.annotationDraft?.notes.some(
												( note ) => !! note.comment.trim()
											),
											onSave: ( draft ) =>
												failed?.length
													? updateDraft( ( current ) => ( {
															failedPrompts: current.failedPrompts?.map( ( q ) =>
																q.id === item.id ? updateQueuedPromptDraft( item, draft ) : q
															),
													  } ) )
													: updateQueuedPrompt( updateQueuedPromptDraft( item, draft ) ),
											onClose: () =>
												failed?.length
													? setEditingFirstId( undefined )
													: finishEditingQueuedPrompt( item.id ),
										} );
									} }
									onReorder={ ( ids ) =>
										failed?.length
											? updateDraft( {
													failedPrompts: ids.map( ( id ) => failed.find( ( q ) => q.id === id )! ),
											  } )
											: reorderQueuedPrompts( ids )
									}
									onSend={ ( item ) =>
										failed?.length
											? retryFirst( item )
											: void sendQueuedPrompt( item ).catch( ( error ) =>
													toast.error( __( 'Couldn’t send the queued message' ), {
														description: getErrorMessage( error ),
													} )
											  )
									}
								/>
							) : undefined
						}
						busy={ composerBusy }
						sendWhileWaitingForAnswer={ sendWhileWaitingForAnswer }
						startingChat={ !! firstSend }
						followUpBehavior={ preferences?.followUpBehavior }
						steeringAvailable={ steeringAvailable }
						isInterrupting={ isInterrupting }
						model={ currentModel }
						onSend={ sendWithAutoStart }
						onOpenReply={ openMessage }
						onAnswer={
							freeFormQuestion && freeFormQuestion === targetQuestion
								? answerTargetQuestion
								: undefined
						}
						onInterrupt={ interrupt }
						sessionId={ sessionId }
						draftKey={ draftKey }
						provider={ sessionProvider }
						onModelChange={
							sessionId
								? undefined
								: ( model, provider ) => updateDraft( { model, provider, thinking: undefined } )
						}
						thinking={ thinking }
						onThinkingChange={ ( picked ) =>
							sessionId
								? setThinking( { model: currentModel, thinking: picked } )
								: updateDraft( { thinking: picked } )
						}
						autoFocus={ isEmpty }
						entries={ data?.entries }
						ownerSiteId={ ownerSite?.id }
						onNewChat={
							ownerSite
								? () =>
										void navigate( {
											to: '/sites/$siteId/new',
											params: { siteId: ownerSite.id },
										} )
								: undefined
						}
						onSwitchSession={ switchSession }
						placeholder={ composerPlaceholder }
						placeholderBusy={ isSiteStarting || isSiteStopping }
						onStartSite={
							canAutoStart && ( ! ownerSite.running || isSiteStarting || isSiteStopping )
								? () => startSitePreview( ownerSite.id )
								: undefined
						}
						onStopSite={
							canAutoStart && ownerSite.running ? () => stopSite( ownerSite.id ) : undefined
						}
						siteActionDisabled={ isSiteBusy }
						onAnnotate={ beginAnnotating }
						annotationDisabled={
							! canTogglePreview || ! preview || ! connector.capabilities.annotatePreview
						}
						environment={ effectiveEnvironment }
						siteAgents={ agents }
						siteAgent={ siteAgent }
						onAgentChange={
							canChooseAgent ? ( siteAgent ) => updateDraft( { siteAgent } ) : undefined
						}
						onSiteModelChange={ changeSiteModel }
						dropTarget={ gallery?.node ?? frameNode }
						annotationSiteId={ gallery ? gallery.scope : annotationSiteId }
						notice={ notice }
						fallbackNotice={
							remoteEditNotice
								? {
										icon: SiteIcon,
										message: remoteEditNotice,
										onDismiss: () => setDismissedNoticeKey( draftKey ),
								  }
								: undefined
						}
					/>
				</div>
			}
			background={
				emptySessionId === draftKey ? (
					<div className={ styles.emptyState } data-hidden={ ! showEmpty || undefined }>
						{ siteLoading && ! panelVisible ? (
							<VisuallyHidden role="status">{ __( 'Loading site preview' ) }</VisuallyHidden>
						) : null }
						<PreviewParticles
							showDots={ ! panelVisible }
							active={ siteLoading && ! panelVisible }
							showLogo={ siteLoading && ! panelVisible }
						/>
						{ showStoppedPreview ? <StoppedSitePreview site={ ownerSite } /> : null }
					</div>
				) : null
			}
		>
			<div data-chat-transcript className={ clsx( styles.column, styles.conversationSpacing ) }>
				{ incoming ? (
					<PendingTurn
						prompt={ incoming.prompt }
						{ ...toComposerSendAttachments( incoming.attachments ?? [] ) }
					/>
				) : firstSend ? (
					<PendingTurn { ...firstSend } onOpenChat={ switchSession } />
				) : data ? (
					<Conversation
						data={ data }
						siteAgents={ agents }
						isRunning={ isRunning }
						startedAt={ startedAt }
						pendingQuestions={ pendingQuestionTexts }
						pendingAnswers={ pendingAnswers }
						freeFormQuestion={ freeFormQuestion }
						shownQuestion={ targetQuestion }
						onShowQuestion={ setShownQuestion }
						onAnswerQuestion={ answerQuestionFromOption }
						onChooseFreeForm={ chooseFreeFormAnswer }
						queuedPrompts={ queuedPrompts }
						pendingSteers={ pendingSteers }
						sendingPrompt={ sendingPrompt }
						onQuestionReply={
							connector.capabilities.messageReplies && isChatReady ? replyToQuestion : undefined
						}
						branchTitle={ branchSource?.title || branchSource?.firstPrompt }
						onOpenChat={ switchSession }
						onStartChat={ startOfferedChat }
						revealMessage={ revealMessage }
						onBranch={
							connector.branchSession && ! hasActiveRun && ! queuedPrompts.length && ! branching
								? ( entryId ) => {
										if (
											! connector.branchSession ||
											! sessionId ||
											! getCompletedTurnBoundary( data.entries, entryId )
										)
											return;
										setBranching( true );
										void connector
											.branchSession( sessionId, entryId )
											.then( async ( summary ) => {
												await queryClient.invalidateQueries( { queryKey: [ 'sessions' ] } );
												switchSession( summary.id );
											} )
											.catch( ( error ) =>
												toast.error( __( 'Couldn’t branch the chat' ), {
													description: getErrorMessage( error ),
												} )
											)
											.finally( () => setBranching( false ) );
								  }
								: undefined
						}
						onOpenReply={ openMessage }
						onReply={ connector.capabilities.messageReplies ? replyToMessage : undefined }
					/>
				) : null }
			</div>
		</SessionFrame>
	);
}
