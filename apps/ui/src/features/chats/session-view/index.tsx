import {
	hasLocalResponder,
	lastMessageHadNoBot,
	localReplyRecipients,
} from './local-reply-recipients';
import { getFinishedThreadMessage } from '@studio/agent/protocol/sessions/thread';
import { LocalThreadOrigin, LocalThreadRow, threadAuthorName } from './local-threads';
import { gallerySubmission, pendingGalleryEdit } from './conversation/image-gallery/versions';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { DEFAULT_BOT_STEP_MODE } from '@studio/common/lib/user-settings/preferences';
import { getMentions, writeMention } from '@studio/agent/protocol/bot-mention';
import { getBranchOrigin, getCompletedTurnBoundary } from '@studio/agent/protocol/branching';
import { AI_PROVIDER_IDS, findAiModel } from '@studio/providers';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
	getEffectiveSessionProvider,
	offersSessionModel,
	resolveSessionModelForProvider,
	resolveSessionThinking,
} from '@studio/agent/protocol/sessions/model';
import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import { canUsePaidAiModels } from '@studio/common/lib/studio-assistant-quota';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	Button,
	IconButton,
	Spinner,
	VisuallyHidden,
} from '@studio/ds';
import { getRemoteEditNotice, getSiteType, siteIcons } from '@/data/site-environment';
import { ArrowDownIcon } from '@studio/ds/icons';
import { memberKey } from '@/data/queries/use-site-members';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { createPortal } from 'react-dom';
import {
	lazy,
	Suspense,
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
import { getSessionSiteAgent } from '@studio/agent/protocol/sessions/active-site';
import type { SiteAgentSelection } from '@studio/agent/protocol/sessions/types';
import { isLiveSiteId, useSiteExists, useWorkspaceSites } from '@/data/queries/use-live-sites';
import {
	SESSIONS_QUERY_KEY,
	useSession,
	useSessions,
	useSetSessionThinking,
} from '@/data/queries/use-sessions';
import { useOrganizationChannels } from '@/data/queries/use-organization-channels';
import { useOrganizationBots } from '@/data/queries/use-organization-bots';
import { getSiteBotId, isBotOnSite, listBotModels, STUDIO_BOT } from '@studio/common/sites/bots';
import { useUserLocale } from '@/data/queries/use-user-locale';
import {
	useBotChatStatus,
	useRequestChatWait,
	useWaitBotAccess,
} from '@/data/queries/use-site-waits';
import { BotStatusLine } from '@/features/chats/site-conversation/bot-status';
import { useSiteAgents } from '@/data/queries/use-site-agents';
import { resolveDraftSiteAgent, useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useConversationAgents } from '@/data/queries/use-site-conversations';
import { useChatConfirmationCommand } from '@/data/queries/use-chat-confirmation-command';
import {
	isSiteIncomplete,
	useIsSiteBusy,
	useIsSiteStarting,
	useIsSiteStopping,
	useStartSite,
	useStopSiteAction,
	waitForSiteStart,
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
import { StoppedSitePreview } from '@/features/sites';
import type { QueuedPrompt } from '@/data/agent-runs/store';
import type { SiteBotPolicy } from '@studio/providers';
import type { AiModelId, OrganizationBot } from '@/data/core';
import { pendingPreviewChat } from '../pending-preview-chat';
import { Conversation, PendingTurn } from './conversation';
import { QueuedPrompts } from './queued-prompts';
import { EmptyChatBackground } from './empty-chat-background';
import { getQueuedPromptDraft, updateQueuedPromptDraft } from './queued-prompts/edit-prompt';
import { useGalleryComposer } from './conversation/image-gallery/composer-context';
import { SessionFrame } from './session-frame';
import { SessionHeader } from './session-header';
import { AuthorActionsContext, type GetAuthorActions } from '../author-menu';
import { MembersButton, MembersDialog } from '../site-conversation/members';
import { BotStepPicker } from '../site-conversation/bot-step-picker';
import { BotSteps, groupBotSteps, type BotRunSteps } from '../site-conversation/bot-steps';
import { entriesToRenderItems } from './conversation/transcript-items';
import { SelectionReply } from './selection-reply';
import { ChannelBreadcrumb } from './channel-breadcrumb';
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
	headerEndTarget?: HTMLElement | null;
	panelVisible?: boolean;
}

export function SessionView( props: SessionViewProps ) {
	return (
		<SessionUIProvider>
			<SessionViewContent { ...props } />
		</SessionUIProvider>
	);
}

function ComposerActivity( {
	label,
	visible,
	running,
	onJump,
}: {
	label: string;
	visible: boolean;
	running: boolean;
	onJump?: () => void;
} ) {
	return (
		<IconButton
			className={ styles.scrollToLatestButton }
			icon={
				<>
					<Spinner aria-hidden="true" className={ styles.jumpSpinner } />
					{ onJump && <ArrowDownIcon className={ styles.jumpArrow } /> }
				</>
			}
			label={ label }
			variant="neutral"
			shape="round"
			data-running={ running || undefined }
			data-visible={ visible || undefined }
			inert={ ! visible || ! onJump }
			tooltip={ !! onJump }
			onClick={ onJump }
		/>
	);
}

// The settings show parts of chats, so a chat loads them only when needed.
const EditBotDialog = lazy( async () => ( {
	default: ( await import( '@/features/settings' ) ).EditBotDialog,
} ) );

function LocalMembersDialog( {
	session,
	site,
	bots,
	channelName,
	thread,
	member,
	onCreate,
	onClose,
}: {
	session?: string;
	site?: string;
	bots: OrganizationBot[];
	channelName?: string;
	thread?: boolean;
	member?: string;
	onCreate: ( id: string ) => void;
	onClose: () => void;
} ) {
	const connector = useConnector();
	const { data: user } = useAuthUser();
	const queryClient = useQueryClient();
	const queryKey = [ 'organization-chat-members', session, site ];
	const { data: policies, error } = useQuery( {
		queryKey,
		queryFn: () => connector.getOrganizationChatMembers!( { session, site } ),
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
		meta: { persist: false },
	} );
	return (
		<MembersDialog
			local
			channelName={ channelName }
			thread={ thread }
			member={ member }
			members={ {
				error,
				data: policies && {
					canUpdate: true,
					members: [
						{
							type: 'person',
							id: String( user?.id ?? 'local' ),
							name: user?.displayName || __( 'You' ),
						},
						...bots.flatMap( ( { id, name, icon } ) =>
							policies[ id ]
								? [ { type: 'bot' as const, id, name, avatar: icon, ...policies[ id ] } ]
								: []
						),
					],
				},
			} }
			onSave={ async ( changes: Record< string, SiteBotPolicy | null > ) => {
				let id = session;
				if ( ! id ) {
					id = ( await connector.createSession( site ) ).id;
					onCreate( id );
				}
				await connector.getOrganizationChatMembers!( { session: id, site, changes } );
				void queryClient.invalidateQueries( {
					queryKey: [ 'organization-chat-members', id, site ],
				} );
			} }
			onClose={ onClose }
		/>
	);
}

function SessionViewContent( {
	messageId,
	sessionId,
	siteId,
	headerStart,
	hideHeader,
	headerEndTarget,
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
	const recordedSiteAgent =
		data && sessionSummary?.ownerSiteId
			? getSessionSiteAgent( data.entries, sessionSummary.ownerSiteId )
			: undefined;
	const { data: preferences } = useUserPreferences();
	const multiplayer = !! preferences?.multiplayer;
	const channelId = multiplayer ? sessionSummary?.channelId : undefined;
	const { data: channels } = useOrganizationChannels( !! channelId );
	const localMembers = useQuery( {
		queryKey: [ 'organization-chat-members', sessionId, undefined ],
		queryFn: () => connector.getOrganizationChatMembers!( { session: sessionId } ),
		enabled: !! channelId && !! sessionId && !! connector.getOrganizationChatMembers,
		meta: { persist: false },
		retry: false,
	} ).data;
	const channel = channels?.find( ( { id } ) => id === channelId );
	const deletedChannel = !! channelId && !! channels && ! channel;
	// With multiplayer on, a new chat on this computer is with the organization's bots. One started
	// with a site's own agent stays with that site's agents.
	const inOrganization = multiplayer && effectiveEnvironment === 'local' && ! recordedSiteAgent;
	const siteAgents = useSiteAgents( ownerSite );
	const agents = inOrganization ? undefined : siteAgents;
	const siteAgent =
		sessionId || inOrganization
			? recordedSiteAgent
			: resolveDraftSiteAgent( ownerSite, agents, draft );
	const { data: listedBots } = useOrganizationBots( { enabled: multiplayer && ! siteAgent } );
	// The bots to mention: WordPress Studio's own agent is one once there's another.
	const homeBots = useMemo( () => {
		if ( ! inOrganization ) return undefined;
		return channelId ? listedBots ?? [ STUDIO_BOT ] : listedBots?.length === 1 ? [] : listedBots;
	}, [ channelId, inOrganization, listedBots ] );
	// The bots that live on the site take part in its chats too, once the home can say when.
	const organizationBots = useMemo( ():
		| Array< OrganizationBot & { siteName?: string } >
		| undefined => {
		if ( ! inOrganization || ! homeBots || ! ownerSite || ! siteAgents?.length ) return homeBots;
		return [
			...siteAgents.map( ( agent ) => ( {
				...agent,
				id: getSiteBotId( ownerSite.id, agent.id ),
				siteName: ownerSite.name,
			} ) ),
			...( homeBots.length ? homeBots : [ STUDIO_BOT ] ),
		];
	}, [ inOrganization, homeBots, ownerSite, siteAgents ] );
	// Replies keep the picture of a bot that has left this site's chats.
	const mentionedBots = useMemo(
		() => organizationBots?.filter( ( bot ) => isBotOnSite( bot, ownerSite?.id ) ),
		[ organizationBots, ownerSite?.id ]
	);

	// With multiplayer on, the site decides which of its bots answer and on which model, and a message
	// can mention any of them.
	const siteAnswers = multiplayer && !! siteAgent;
	const siteBots = useConversationAgents(
		siteAnswers && effectiveEnvironment === 'live' ? ownerSite : undefined
	);
	const siteMembers = siteBots ?? agents;
	// A reply can name the site's main bot by the ID its chats start with.
	const repliers = useMemo(
		() => ( siteBots && agents ? [ ...siteBots, ...agents ] : agents ?? organizationBots ),
		[ siteBots, agents, organizationBots ]
	);
	const { mutate: switchSiteAgent, isPending: switchingSiteAgent } = useMutation( {
		mutationFn: async ( selection: SiteAgentSelection ) => {
			if ( ! sessionId ) return;
			await connector.setSessionSiteAgent( sessionId, selection );
			await queryClient.invalidateQueries( { queryKey: [ ...SESSIONS_QUERY_KEY, sessionId ] } );
		},
		onError: () => toast.error( __( 'Couldn’t switch the agent' ) ),
	} );
	const changeSiteModel =
		sessionId && siteAgent
			? async ( model: string ) => {
					try {
						await connector.setSessionSiteAgentModel( sessionId, model );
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
		sendingAnswers,
		questionRequestId,
		sendMessage: sendSessionMessage,
		sendToSession,
		interrupt,
		answerQuestion,
		answerQuestions,
		removeQueuedPrompt,
		queuePauseReason,
		suggestedPrompt,
		dismissSuggestedPrompt,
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
	// With multiplayer on, its settings say what Studio's own agent runs on, not the chat.
	const modelEntries = useMemo(
		() => ( multiplayer ? [] : data?.entries ?? [] ),
		[ multiplayer, data?.entries ]
	);
	const usualProvider = getEffectiveSessionProvider( modelEntries, aiSettings );
	const studioModel = multiplayer
		? listBotModels(
				listedBots?.find( ( { id } ) => id === STUDIO_BOT.id ),
				AI_PROVIDER_IDS,
				usualProvider
		  ).find(
				( { provider, model } ) =>
					aiSettings?.accounts[ provider ].connected &&
					offersSessionModel( provider, model, aiSettings.accounts[ provider ] )
		  )
		: undefined;
	const sessionProvider =
		studioModel?.provider ??
		( ( ! multiplayer && ! sessionId && draft.provider ) || usualProvider );
	const isWpcom = ! siteAgent && sessionProvider === 'wpcom';
	const studioNotice = useComposerNotice( sessionProvider, ownerSite );
	// A fresh wpcom session defaults to balanced when the paid tiers are
	// unlocked, fast otherwise.
	const defaultModel = useMemo(
		() =>
			resolveSessionModelForProvider( modelEntries, sessionProvider, {
				canUsePaidModels: canUsePaidAiModels( quota, authUser?.email ),
				account: aiSettings?.accounts[ sessionProvider ],
			} ),
		[ modelEntries, sessionProvider, quota, authUser?.email, aiSettings ]
	);
	const draftModel =
		! multiplayer &&
		! sessionId &&
		draft.model &&
		offersSessionModel( sessionProvider, draft.model, aiSettings?.accounts[ sessionProvider ] )
			? draft.model
			: undefined;
	const currentModel = ( studioModel?.model as AiModelId ) || draftModel || defaultModel;
	const pinnedThinking = pinnedModelEffort( preferences, sessionProvider, currentModel );
	const previewRequest = useSyncExternalStore(
		pendingPreviewChat.subscribe,
		pendingPreviewChat.getSnapshot
	);
	const incoming = ! sessionId && previewRequest?.siteId === siteId ? previewRequest : null;
	const isEmpty = useMemo(
		() =>
			! ( data?.entries ?? [] ).some(
				( entry ) => entry.type === 'custom' && entry.customType === 'studio.user_prompt'
			),
		[ data?.entries ]
	);
	const startOfferedChat = useStartSiteChat( sessionProvider, currentModel, pinnedThinking );
	const pendingQuestionTexts = useMemo(
		() => new Set( pendingQuestions.map( ( q ) => q.question ) ),
		[ pendingQuestions ]
	);
	const waitingForAnswer = pendingQuestions.length > 0;
	const botStatus = useBotChatStatus(
		ownerSite,
		sessionId,
		recordedSiteAgent?.agentId,
		isRunning,
		!! multiplayer
	);
	const requestWait = useRequestChatWait( ownerSite, sessionId, botStatus.refetch );
	const botTranscript = botStatus.data?.messages;
	const botSteps = useMemo( () => {
		if ( ! multiplayer || ! botTranscript?.some( ( row ) => row.step ) ) return;
		const grouped = groupBotSteps( botTranscript, botStatus.data ?? {} );
		const byEntry = new Map< string, BotRunSteps[] >();
		const items = entriesToRenderItems( data?.entries ?? [], sessionId ).flatMap( ( item ) =>
			( item.kind === 'user-text' || ( item.kind === 'assistant-text' && item.copyText ) ) &&
			item.entryId
				? [ { ...item, entryId: item.entryId } ]
				: []
		);
		// The saved A2A reply and the site's copy use different message IDs.
		const entriesByText = new Map< string, string[] >();
		for ( const item of items ) {
			if ( item.kind !== 'assistant-text' ) continue;
			const text = item.copyText!.trim();
			const matches = entriesByText.get( text ) ?? [];
			matches.push( item.entryId );
			entriesByText.set( text, matches );
		}
		const trailing: BotRunSteps[] = [];
		const place = ( group: BotRunSteps, entryId?: string ) => {
			// Steps without a matching reply go where they happened.
			const before =
				entryId ??
				( group.running
					? undefined
					: items.find( ( { timestamp } ) => ( timestamp ?? 0 ) >= group.lastStepAt )?.entryId );
			if ( before ) byEntry.set( before, [ group, ...( byEntry.get( before ) ?? [] ) ] );
			else trailing.unshift( group );
		};
		for ( const group of [ ...grouped.standalone.values() ].flat().reverse() ) place( group );
		for ( let i = botTranscript.length - 1; i >= 0; i-- ) {
			const row = botTranscript[ i ];
			if ( row.step || row.role !== 'assistant' ) continue;
			const entryId = entriesByText.get( row.text.trim() )?.pop();
			const group = grouped.byReply.get( row.id );
			if ( group ) place( group, entryId );
		}
		return { byEntry, trailing };
	}, [ multiplayer, botTranscript, botStatus.data, data?.entries, sessionId ] );
	const stepMode = preferences?.botStepMode ?? DEFAULT_BOT_STEP_MODE;
	const beforeMessage = useCallback(
		( id: string ) => {
			return botSteps?.byEntry
				.get( id )
				?.map( ( group ) => <BotSteps key={ group.id } group={ group } mode={ stepMode } /> );
		},
		[ botSteps, stepMode ]
	);
	const waitAccess = useWaitBotAccess(
		ownerSite,
		botStatus.data?.waitingAgents?.map( ( wait ) => wait.agent ) ?? []
	);
	const locale = useUserLocale() ?? navigator.language;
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
	const sendDraft = useSendSiteDraft( ownerSite, agents );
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
	// The scroller only exists in the loaded frame, which can mount well after
	// the session data arrives (a cold start serves the session from the
	// persisted cache while the quota check is still pending). Keeping the node
	// in state lets the scroll effects re-run when it appears; a ref can't.
	const [ scrollNode, setScrollNode ] = useState< HTMLDivElement | null >( null );
	const composerRef = useRef< ComposerHandle >( null );
	const canReplyInThread =
		multiplayer &&
		! deletedChannel &&
		connector.capabilities.localMachine &&
		effectiveEnvironment === 'local' &&
		sessionSummary?.isChannelMain;
	const findThread = ( entryId: string ) =>
		sessions?.find(
			( row ) =>
				! row.archived &&
				row.threadOrigin?.sessionId === sessionId &&
				row.threadOrigin?.entryId === entryId
		);
	const selectThreadReply = ( entryId: string ) => {
		const message = data && getFinishedThreadMessage( data.entries, entryId );
		if ( message )
			composerRef.current?.setThread( {
				id: message.entryId,
				text: message.text,
				name: threadAuthorName( message.author ),
			} );
	};
	const sendThreadReply = async (
		entryId: string,
		prompt: string,
		options?: Parameters< typeof sendMessage >[ 1 ]
	) => {
		if ( ! canReplyInThread || ! sessionId )
			throw new Error( __( 'This channel is no longer available.' ) );
		await startSiteForSend( prompt );
		const thread = findThread( entryId );
		// Its own queue holds the reply while a bot is still answering there.
		if ( thread ) return sendToSession( thread.id, prompt, options );
		try {
			const { sessionId: threadId } = await connector.continueSession( sessionId, prompt, {
				...options,
				threadEntryId: entryId,
			} );
			if ( threadId )
				void queryClient.invalidateQueries( {
					queryKey: [ ...SESSIONS_QUERY_KEY, threadId ],
					refetchType: 'all',
				} );
			await queryClient.invalidateQueries( { queryKey: SESSIONS_QUERY_KEY, exact: true } );
		} catch ( error ) {
			toast.error( __( 'Couldn’t send the thread reply' ), {
				description: getErrorMessage( error ),
			} );
			throw error;
		}
	};
	const renderThreadRow = ( entryId: string ) => {
		const thread = findThread( entryId );
		return (
			thread && (
				<LocalThreadRow
					thread={ thread }
					findAuthor={ ( type, id ) => {
						if ( type === 'person' ) return { name: __( 'You' ) };
						const bot = repliers?.find( ( candidate ) => candidate.id === id );
						return bot && { name: bot.name, avatar: bot.icon };
					} }
				/>
			)
		);
	};
	const canSendImages =
		!! siteAgent || modelSupportsImages( aiSettings, sessionProvider, currentModel ) !== false;
	const { dock, target: gallery } = useGalleryComposer( canSendImages );

	const galleryPhoto = siteAgent ? undefined : gallery?.image;
	const editingPhoto =
		galleryPhoto?.entryId &&
		hasActiveRun &&
		pendingGalleryEdit( data?.entries ) === galleryPhoto.entryId;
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
					if ( reply.sessionId !== sessionId ) return;
					composerRef.current?.setReply( reply );
					return;
				}
				composerRef.current?.appendDraft( formatComposerTextQuote( text ) );
			} ),
		[ sessionId ]
	);
	const scrollContent = useMemo(
		() => [ data, sendingPrompt, firstSend, queuedPrompts, botSteps ],
		[ data, sendingPrompt, firstSend, queuedPrompts, botSteps ]
	);
	const {
		isScrolledAway,
		scrollToLatest: scrollToEnd,
		prepareSend,
	} = useAnchoredScroll( {
		scrollNode,
		sessionId: draftKey,
		content: scrollContent,
		paused: waitingForAnswer,
	} );
	useSessionCommands( sessionId, ownerSite?.id );
	const annotationSiteId = ownerSite?.id;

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
	const { mutate: startSite, mutateAsync: startSiteAsync } = useStartSite();
	const { mutate: startSitePreview } = useStartSiteWithChat();
	const stopSite = useStopSiteAction();
	const isSiteStarting = useIsSiteStarting( ownerSite?.id );
	const isSiteStopping = useIsSiteStopping( ownerSite?.id );
	const preview = useOptionalSessionPreviewUI();
	const revealingSiteId = preview?.revealingSiteId;
	const openSettings = useOpenSettings();
	const showsMembers =
		inOrganization &&
		! deletedChannel &&
		connector.getOrganizationChatMembers &&
		mentionedBots &&
		( channelId ||
			mentionedBots.some(
				// The bots of a stopped site can't say when they answer.
				( bot ) => bot.id !== STUDIO_BOT.id && ( ! bot.siteName || ownerSite?.running )
			) );
	const [ shownMember, setShownMember ] = useState< string >();
	const [ editedBot, setEditedBot ] = useState< string >();
	const getAuthorActions: GetAuthorActions = ( { type, id, name } ) => {
		if ( type === 'person' ) return {};
		const inChat = ( siteAnswers ? siteMembers : mentionedBots )?.some( ( bot ) => bot.id === id );
		// Bots that live on a site are changed there.
		const isOwn = inOrganization && !! listedBots?.some( ( bot ) => bot.id === id );
		return {
			mention: inChat
				? () => composerRef.current?.addMention( writeMention( 'bot', id, name ) )
				: undefined,
			showMember:
				showsMembers && inChat ? () => setShownMember( memberKey( { type, id } ) ) : undefined,
			edit: isOwn ? () => setEditedBot( id ) : undefined,
			showBots: isOwn ? () => openSettings( 'bots' ) : undefined,
		};
	};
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
		! panelVisible && !! ownerSite && ( ! ownerSite.running || isSiteStopping ) && ! isSiteStarting;
	const isSiteBusy = useIsSiteBusy( ownerSite );
	const canAutoStart = !! ownerSite && effectiveEnvironment === 'local';
	const hasSiteAgent = !! siteAgent;
	const startsOnSend =
		canAutoStart &&
		!! preferences?.autoStartSiteOnChat &&
		! ownerSite.running &&
		! isSiteBusy &&
		! isSiteIncomplete( ownerSite );
	// A local site's own agent answers from the site, so it needs the site running.
	const stoppedAgentNotice =
		siteAgent && canAutoStart && preferences && ! ownerSite.running && ! startsOnSend
			? {
					message: __( 'Start the site to chat with its agent.' ),
					action: {
						label: __( 'Start site' ),
						onClick: () => startSitePreview( ownerSite.id ),
						loading: isSiteStarting,
					},
			  }
			: undefined;
	const notice = siteAgent ? stoppedAgentNotice : studioNotice;
	const { mutate: setThinking } = useSetSessionThinking( sessionId ?? '' );
	const thinking = multiplayer
		? pinnedThinking
		: sessionId
		? resolveSessionThinking( data?.entries ?? [], currentModel )
		: draft.thinking ?? pinnedThinking;
	// Returns nothing when there is nothing to wait for, so a message sends or queues at once.
	const startSiteForSend = useCallback(
		( prompt: string ): Promise< unknown > | undefined => {
			// A bot that lives on the site can only answer once it runs.
			const mentionsSiteBot = getMentions( prompt ).some(
				( { id } ) => organizationBots?.some( ( bot ) => bot.siteName && bot.id === id )
			);
			if ( mentionsSiteBot && ownerSite && ! startsOnSend ) {
				return waitForSiteStart( queryClient, ownerSite.id );
			}
			if ( startsOnSend && ( hasSiteAgent || mentionsSiteBot ) ) {
				return startSiteAsync( ownerSite.id );
			}
			if ( startsOnSend ) startSite( ownerSite.id );
		},
		[
			startsOnSend,
			hasSiteAgent,
			organizationBots,
			queryClient,
			ownerSite,
			startSite,
			startSiteAsync,
		]
	);
	const sendWithAutoStart = useCallback(
		async ( prompt: string, attachments?: Parameters< typeof sendMessage >[ 1 ] ) => {
			const starting = startSiteForSend( prompt );
			if ( starting ) await starting;
			const id = crypto.randomUUID();
			prepareSend( id );
			const payload =
				galleryPhoto && attachments ? gallerySubmission( attachments, galleryPhoto ) : attachments;
			return sendMessage( prompt, { ...payload, turnId: id } );
		},
		[ startSiteForSend, sendMessage, prepareSend, galleryPhoto ]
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
	const isChatReady =
		( !! data || ( ! sessionId && !! ownerSite ) ) &&
		! deletedChannel &&
		! isQuotaLoading &&
		! notice &&
		! isOutOfCredits;

	function scrollToLatest() {
		const decision = scrollNode?.querySelector< HTMLElement >( '[data-pending-decision]' );
		if ( waitingForAnswer && decision ) {
			decision.scrollIntoView( { block: 'center' } );
			decision
				.querySelector< HTMLElement >( 'fieldset[tabindex="-1"]' )
				?.focus( { preventScroll: true } );
		} else scrollToEnd();
	}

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
				composerRef.current?.setReplyDraft( reply, answer );
				return;
			}
			if ( ! answer ) return;
			const key = JSON.stringify( [ entryId, answer ] );
			if ( sendingQuestionReplies.current.has( key ) ) return;
			sendingQuestionReplies.current.add( key );
			void sendWithAutoStart( answer, { reply } )
				.catch( () => undefined )
				.finally( () => sendingQuestionReplies.current.delete( key ) );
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
				const reply = image.entryId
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
	}, [ gallery, sessionId, sendWithAutoStart ] );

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

	const isChatLoading =
		( sessionId && ( isLoading || notFound || ! data ) ) || ( ! ownerSite && ! data );
	// isQuotaLoading holds the composer back until the entitlement check
	// resolves, so the view settles once — gate or chat — with no composer
	// flash. Signed-out and failed quota queries report isLoading false.
	// The check starts only once the account loads, which can be after the chat
	// shows: replacing it then would close its dialogs and drop focus.
	const [ hasShownChat, setHasShownChat ] = useState( false );
	const showsSkeleton = isChatLoading || ( isQuotaLoading && ! incoming && ! hasShownChat );
	if ( ! showsSkeleton && ! hasShownChat ) {
		setHasShownChat( true );
	}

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

	if ( showsSkeleton ) {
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

	const galleryStatus = isInterrupting
		? __( 'Stopping…' )
		: waitingForAnswer
		? __( 'Waiting for your answer' )
		: isRunning || sendingPrompt
		? editingPhoto
			? __( 'Editing image…' )
			: __( 'Working…' )
		: null;
	const activity = gallery ? (
		<span
			className={ styles.scrollToLatestWrap }
			role="status"
			data-gallery-activity={ galleryStatus ? '' : undefined }
		>
			{ waitingForAnswer && ! isInterrupting ? (
				<span className={ styles.galleryPrompt }>{ galleryStatus }</span>
			) : (
				<>
					<VisuallyHidden>{ galleryStatus }</VisuallyHidden>
					<ComposerActivity
						label={ galleryStatus ?? '' }
						visible={ !! galleryStatus }
						running={ !! galleryStatus }
					/>
				</>
			) }
		</span>
	) : (
		<span className={ styles.scrollToLatestWrap }>
			<ComposerActivity
				label={ waitingForAnswer ? __( 'Jump to pending decision' ) : __( 'Jump to latest' ) }
				visible={ isScrolledAway }
				running={ isRunning }
				onJump={ scrollToLatest }
			/>
		</span>
	);

	const renderMembers = ( close: () => void, member?: string ) => (
		<LocalMembersDialog
			session={ sessionId ?? draft.sessionId }
			site={ ownerSite?.id }
			bots={ mentionedBots ?? [] }
			channelName={ sessionSummary?.isChannelMain ? channel?.name : undefined }
			thread={ !! channelId && ! sessionSummary?.isChannelMain }
			member={ member }
			onCreate={ ( id ) => updateDraft( { sessionId: id } ) }
			onClose={ close }
		/>
	);
	const membersButton = showsMembers && <MembersButton>{ renderMembers }</MembersButton>;
	const headerActions = (
		<>
			{ botSteps && <BotStepPicker /> }
			{ membersButton }
		</>
	);

	return (
		<SessionFrame
			session={ data?.summary?.isChannelMain ? undefined : data?.summary }
			galleryDock={ dock }
			scrollRef={ setScrollNode }
			rootRef={ setFrameNode }
			header={
				hideHeader ? (
					headerEndTarget && ( membersButton || botSteps ) ? (
						createPortal( headerActions, headerEndTarget )
					) : null
				) : (
					<SessionHeader
						start={ headerStart }
						context={ <ChannelBreadcrumb session={ sessionSummary } site={ ownerSite } /> }
						siteName={ data?.summary.ownerSiteName }
						site={ ownerSite }
						live={ isLiveSiteId( sessionSummary?.ownerSiteId ) }
						end={ headerActions }
					/>
				)
			}
			composer={
				deletedChannel ? (
					<div className={ clsx( styles.column, styles.composerColumn ) }>
						<Alert>
							<AlertTitle>{ __( 'This channel was deleted' ) }</AlertTitle>
							<AlertDescription>{ __( 'You can still read this chat.' ) }</AlertDescription>
						</Alert>
					</div>
				) : (
					<div inert={ !! incoming } className={ clsx( styles.column, styles.composerColumn ) }>
						{ gallery ? createPortal( activity, gallery.node ) : activity }
						{ recordedSiteAgent &&
							ownerSite?.running &&
							botStatus.data?.waitingAgents !== undefined && (
								<BotStatusLine
									key={ sessionId }
									status={ {
										...botStatus.data,
										needsYouAgents: waitingForAnswer
											? [ recordedSiteAgent.agentId ]
											: botStatus.data.needsYouAgents,
									} }
									workingShown
									onLeave={ () => composerRef.current?.focus() }
									name={ ( id ) =>
										siteMembers?.find( ( agent ) => agent.id === id )?.name || id || __( 'A bot' )
									}
									locale={ locale }
									requestWait={ requestWait }
									canChat={ ( id ) =>
										! botStatus.isError &&
										( ownerSite.liveRemote
											? waitAccess.has( id )
											: !! botStatus.data?.canChatAgents?.includes( id ) )
									}
								/>
							) }
						<Composer
							ref={ composerRef }
							noBotAsked={ !! channelId && ! composerBusy && lastMessageHadNoBot( data?.entries ) }
							recipients={
								localMembers &&
								( ( text, thread ) =>
									localReplyRecipients( text, data, mentionedBots ?? [], localMembers, thread ) )
							}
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
														failedPrompts: ids.map(
															( id ) => failed.find( ( q ) => q.id === id )!
														),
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
							startingChat={ !! firstSend || switchingSiteAgent }
							followUpBehavior={ preferences?.followUpBehavior }
							suggestion={
								preferences?.promptSuggestions !== false &&
								! queuedPrompts.length &&
								! waitingForAnswer
									? suggestedPrompt
									: undefined
							}
							onDismissSuggestion={ dismissSuggestedPrompt }
							steeringAvailable={ steeringAvailable }
							isInterrupting={ isInterrupting }
							model={ currentModel }
							onSend={ ( prompt, options ) =>
								options?.thread
									? sendThreadReply( options.thread.id, prompt, options )
									: sendWithAutoStart( prompt, options )
							}
							onOpenReply={ openMessage }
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
							onAnnotate={ channelId ? undefined : beginAnnotating }
							annotationDisabled={ ! ownerSite || ! preview }
							environment={ effectiveEnvironment }
							bots={ siteAnswers ? siteMembers : mentionedBots }
							siteAgents={ siteAnswers ? undefined : agents }
							showInitials={ multiplayer }
							siteAgent={ siteAgent }
							offerStudioAgent={ ! ownerSite?.agentsOnly && ( ! sessionId || ! siteAgent ) }
							onAgentChange={
								// A chat with a site agent can move to another of the site's agents.
								sessionId && data && siteAgent
									? ( selection ) => {
											if ( selection && selection.agentId !== siteAgent.agentId ) {
												switchSiteAgent( selection );
											}
									  }
									: ! sessionId && ! draft.sessionId
									? ( selection ) => updateDraft( { siteAgent: selection } )
									: undefined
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
				)
			}
			background={
				<EmptyChatBackground
					key={ draftKey }
					visible={ showEmpty }
					loading={ siteLoading && ! panelVisible }
				>
					{ siteLoading && ! panelVisible && (
						<VisuallyHidden role="status">{ __( 'Loading site preview' ) }</VisuallyHidden>
					) }
					{ showStoppedPreview ? <StoppedSitePreview site={ ownerSite } /> : null }
				</EmptyChatBackground>
			}
		>
			<div data-chat-transcript className={ clsx( styles.column, styles.conversationSpacing ) }>
				{ incoming ? (
					<PendingTurn
						prompt={ incoming.prompt }
						showStarting={ ! channelId }
						{ ...toComposerSendAttachments( incoming.attachments ?? [] ) }
					/>
				) : firstSend ? (
					<PendingTurn { ...firstSend } onOpenChat={ switchSession } />
				) : data ? (
					<AuthorActionsContext value={ multiplayer ? getAuthorActions : undefined }>
						<Conversation
							beforeMessage={ botSteps ? beforeMessage : undefined }
							trailingSteps={ botSteps?.trailing.map( ( group ) => (
								<BotSteps key={ group.id } group={ group } mode={ stepMode } />
							) ) }
							origin={
								multiplayer &&
								data.summary.threadOrigin && (
									<LocalThreadOrigin origin={ data.summary.threadOrigin } />
								)
							}
							onThreadReply={ canReplyInThread ? selectThreadReply : undefined }
							threadRow={ canReplyInThread ? renderThreadRow : undefined }
							data={ data }
							siteAgents={ repliers }
							showAvatars={ multiplayer }
							showStudioAvatar={ inOrganization }
							isRunning={ isRunning && ( ! channelId || hasLocalResponder( data.entries ) ) }
							startedAt={ startedAt }
							pendingQuestions={ pendingQuestionTexts }
							pendingAnswers={ pendingAnswers }
							sendingAnswers={ sendingAnswers }
							questionRequestId={ questionRequestId }
							liveQuestions={ pendingQuestions }
							onAnswerQuestion={ answerQuestion }
							onAnswerQuestions={ answerQuestions }
							queuedPrompts={ queuedPrompts }
							pendingSteers={ pendingSteers }
							sendingPrompt={ sendingPrompt }
							onQuestionReply={ isChatReady ? replyToQuestion : undefined }
							branchTitle={ branchSource?.title || branchSource?.firstPrompt }
							onOpenChat={ switchSession }
							onStartChat={ startOfferedChat }
							revealMessage={ revealMessage }
							onBranch={
								connector.branchSession &&
								! deletedChannel &&
								! hasActiveRun &&
								! queuedPrompts.length &&
								! branching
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
							onReply={ replyToMessage }
						/>
					</AuthorActionsContext>
				) : null }
				{ sessionId && frameNode && scrollNode && ! gallery && (
					<SelectionReply
						key={ sessionId }
						frame={ frameNode }
						viewport={ scrollNode }
						onReply={ replyToMessage }
					/>
				) }
			</div>
			{ shownMember && renderMembers( () => setShownMember( undefined ), shownMember ) }
			{ editedBot && (
				<Suspense>
					<EditBotDialog id={ editedBot } onClose={ () => setEditedBot( undefined ) } />
				</Suspense>
			) }
		</SessionFrame>
	);
}
