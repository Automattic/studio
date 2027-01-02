import { ThreadOrigin } from '../threads/thread-origin';
import { getMentions, mentionPattern, writeMention } from '@studio/agent/protocol/bot-mention';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { DEFAULT_BOT_STEP_MODE } from '@studio/common/lib/user-settings/preferences';
import { Button, ToolbarButton, VisuallyHidden } from '@studio/ds';
import {
	ChevronRightIcon,
	GlobeIcon,
	MessageSquareTextIcon,
	PaperclipIcon,
} from '@studio/ds/icons';
import { DEFAULT_PROVIDER_ID, getDefaultAiModel, normalizeChannelSiteUrl } from '@studio/providers';
import { Link, useLocation, useNavigate, useRouter } from '@tanstack/react-router';
import { __, _n, _x, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	Fragment,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ComponentProps,
	type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { errorMessage, showToast, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { getWpcomPageUrl } from '@/data/live-preview';
import {
	useSiteExists,
	useWorkspaceSites,
	useWorkspaceSiteLists,
} from '@/data/queries/use-live-sites';
import { useSiteApprovals } from '@/data/queries/use-site-approvals';
import {
	memberKey,
	useSiteConversationMembers,
	useSiteMembers,
} from '@/data/queries/use-site-members';
import {
	NoAccessError,
	SendError,
	useConversationAgents,
	useFindMissingAgents,
	useConversationChannel,
	useOpenChannel,
	useSendToSiteConversation,
	useSiteConversation,
	useIsSiteConversationCached,
	useLoadEarlierMessages,
	useStartChannelThread,
} from '@/data/queries/use-site-conversations';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { getSiteDisplayName } from '@/data/site-display-name';
import { useOpenSite } from '@/data/use-open-site';
import {
	getSiteAnnotations,
	type PreviewAnnotation,
	removeAnnotations,
	subscribeAnnotationSend,
	truncateText,
} from '@/features/annotations';
import type { ComposerAttachment } from '@/data/use-composer-attachments';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import conversationStyles from '@/features/chats/session-view/conversation/style.module.css';
import { StartingActivity } from '@/features/chats/session-view/conversation/trace';
import { SessionFrame } from '@/features/chats/session-view/session-frame';
import { SessionHeader } from '@/features/chats/session-view/session-header';
import sessionStyles from '@/features/chats/session-view/style.module.css';
import { useAnchoredScroll } from '@/features/chats/session-view/use-anchored-scroll';
import { useMessageNavigation } from '@/features/chats/session-view/use-message-navigation';
import {
	Composer,
	hasComposerDraft,
	pendingComposerDraftSlot,
	saveComposerDraft,
	type ComposerHandle,
	type ThreadTarget,
} from '@/features/composer';
import { ApprovalCard } from './approval-card';
import { BotStatusLine, workingBotsLabel } from './bot-status';
import { BotStepPicker } from './bot-step-picker';
import { BotSteps, groupBotSteps } from './bot-steps';
import { replyRecipients, shouldShowNoBotAsked } from './reply-recipients';
import { useRequestChatWait, useWaitBotAccess } from '@/data/queries/use-site-waits';
import { SiteQuestion } from './question';
import { ChannelActions } from './channel-actions';
import { ChannelThreads } from './channel-threads';
import { AuthorActionsContext, AuthorMenu, type GetAuthorActions } from '../author-menu';
import { MemberName } from '../member-name';
import { ThreadActions } from './thread-actions';
import { replyCountLabel, ThreadDetails } from '../threads/thread-details';
import { MembersButton, MembersDialog } from './members';
import { useReloadPreviewAfterBotRun } from './use-reload-preview-after-bot-run';
import styles from './style.module.css';
import threadStyles from '../threads/style.module.css';
import type { SiteConversation, SiteDetails } from '@/data/core';

function SiteMembersDialog( {
	site,
	conversationId,
	channelId,
	channelName,
	threadOf,
	agentId,
	viewer,
	showBotAccess,
	member,
	onClose,
}: {
	site: SiteDetails;
	conversationId: string;
	channelId?: string;
	channelName?: string;
	threadOf?: string;
	agentId?: string;
	viewer?: string | null;
	showBotAccess: boolean;
	member?: string;
	onClose: () => void;
} ) {
	const navigate = useNavigate();
	const { members, save, add, remove, refresh, canRemove } = useSiteMembers(
		site,
		conversationId,
		channelId,
		threadOf,
		viewer
	);
	return (
		<MembersDialog
			members={ members }
			channelName={ channelName }
			thread={ !! threadOf }
			showBotAccess={ showBotAccess }
			member={ member }
			onSave={ save }
			// A chat that isn't in a channel is private.
			manage={
				channelId || threadOf
					? {
							site,
							thread: ! channelId,
							onAdd: add,
							onRemove: async ( member ) => {
								if ( await remove( member ) ) return;
								onClose();
								await navigate( {
									to: '/sites/$siteId',
									params: { siteId: site.id },
									replace: true,
								} );
								void refresh();
							},
							// The bot a thread was started with always stays in it.
							canRemove: ( member ) =>
								canRemove( member ) &&
								!! ( channelId || member.type === 'person' || member.id !== agentId ),
					  }
					: undefined
			}
			onClose={ onClose }
			loadingLabel={ __( 'Connecting to your site…' ) }
		/>
	);
}

type Message = SiteConversation[ 'messages' ][ number ];

function ThreadLink( {
	siteId,
	thread,
	leading,
	findAuthor,
	locale,
}: {
	siteId: string;
	leading: boolean;
	thread: NonNullable< Message[ 'thread' ] >;
	findAuthor: ComponentProps< typeof ThreadDetails >[ 'findAuthor' ];
	locale: string;
} ) {
	const working = [ ...new Set( thread.activeAgents ) ];
	const workingLabel = working.length
		? workingBotsLabel(
				working.map( ( id ) => findAuthor( 'bot', id )?.name || id ),
				new Intl.ListFormat( locale )
		  )
		: undefined;
	return (
		<Link
			className={ threadStyles.threadLink }
			data-leading={ leading || undefined }
			data-joined-above
			to="/sites/$siteId/conversations/$conversationId"
			params={ { siteId, conversationId: thread.id } }
		>
			<ThreadDetails
				thread={ thread }
				fromMessage
				findAuthor={ findAuthor }
				workingLabel={ workingLabel }
			/>
		</Link>
	);
}

// Where a bot was when it sent a message here, so people can see why it did.
function SentFrom( {
	site,
	from: { conversationId, runId },
}: {
	site: SiteDetails;
	from: NonNullable< Message[ 'sentFrom' ] >;
} ) {
	const { channel, addedThread, isPending } = useConversationChannel( site, conversationId );
	if ( isPending ) return null;
	const isMain = channel?.mainConversationId === conversationId;
	const thread = channel?.threads.find( ( { id } ) => id === conversationId ) ?? addedThread;
	return (
		<Link
			className={ threadStyles.sentFrom }
			to="/sites/$siteId/conversations/$conversationId"
			params={ { siteId: site.id, conversationId } }
			hash={ runId && `run-${ runId }` }
			hashScrollIntoView={ false }
		>
			{ isMain
				? sprintf( /* translators: %s: channel name. */ __( 'Sent from #%s' ), channel.name )
				: thread?.title
				? sprintf( /* translators: %s: thread title. */ __( 'Sent from “%s”' ), thread.title )
				: __( 'Sent from another conversation' ) }
		</Link>
	);
}

// Where a bot sent a message from here, whether or not it says so itself.
function SentTo( {
	site,
	to: { conversationId, messageId },
	sender,
}: {
	site: SiteDetails;
	to: NonNullable< Message[ 'sentTo' ] >[ number ];
	// Who sent it, when that isn't clear from the message above.
	sender?: string;
} ) {
	const { channel, addedThread, isPending } = useConversationChannel( site, conversationId );
	if ( isPending ) return null;
	const target = channel
		? `#${ channel.name }`
		: addedThread?.title
		? sprintf(
				/* translators: %s: thread title. */ _x( '“%s”', 'thread title' ),
				addedThread.title
		  )
		: __( 'another conversation' );
	return (
		<Link
			className={ threadStyles.sentTo }
			to="/sites/$siteId/conversations/$conversationId"
			params={ { siteId: site.id, conversationId } }
			hash={ channel?.mainConversationId === conversationId ? `message-${ messageId }` : undefined }
			hashScrollIntoView={ false }
		>
			{ sender
				? sprintf(
						/* translators: 1: bot name. 2: channel, such as #Launch, or thread title. */
						__( '%1$s sent a message to %2$s' ),
						sender,
						target
				  )
				: sprintf(
						/* translators: %s: channel, such as #Launch, or thread title. */
						__( 'Sent a message to %s' ),
						target
				  ) }
		</Link>
	);
}

// Consecutive messages from the same person or agent read as one group.
function groupMessages( messages: Message[], identifyPeople: boolean ) {
	const groups: Message[][] = [];
	for ( const message of messages ) {
		const first = groups.at( -1 )?.[ 0 ];
		if (
			first?.role === message.role &&
			( identifyPeople && message.role === 'user' && ( first.authorId || message.authorId )
				? first.authorId === message.authorId
				: first.author === message.author && first.agent === message.agent )
		) {
			groups.at( -1 )!.push( message );
		} else {
			groups.push( [ message ] );
		}
	}
	return groups;
}

// Says what a note is about, as the text of what was clicked. The page's own text mentions nobody.
function describeTarget( { nearbyText, tag }: PreviewAnnotation ) {
	const text = nearbyText?.replace( mentionPattern, '@$1' ).trim();
	if ( text ) return `“${ truncateText( text, 120 ) }”`;
	return tag && `<${ tag }>`;
}

// The preview's own parameters, such as a private share code, aren't part of the page's address.
function getPageUrl( { url, path }: PreviewAnnotation, site: SiteDetails | undefined ) {
	const remote = site?.liveRemote;
	return url && remote?.provider === 'wpcom'
		? getWpcomPageUrl( url, remote.site.preview?.shareUrl )
		: url || path;
}

const getMessageTop = ( scrollNode: HTMLElement | null, id: string ) =>
	Array.from( scrollNode?.querySelectorAll< HTMLElement >( '[data-message-id]' ) ?? [] )
		.find( ( node ) => node.dataset.messageId === id )
		?.getBoundingClientRect().top;

function EarlierMessages( {
	site,
	conversationId,
	earlier,
	firstId,
	scrollNode,
	reveal,
	few,
}: {
	site: SiteDetails;
	conversationId: string;
	earlier?: number;
	firstId?: string;
	scrollNode: HTMLElement | null;
	reveal?: string;
	// Bots' steps can fill a page, leaving hardly any messages to read.
	few: boolean;
} ) {
	const load = useLoadEarlierMessages( site, conversationId );
	const [ loading, setLoading ] = useState( false );
	const held = useRef< { id: string; top: number; refocus: boolean; before: number } | null >(
		null
	);
	const button = useRef< HTMLButtonElement >( null );
	const [ loaded, setLoaded ] = useState( false );
	// What someone was reading stays in place when messages appear above it.
	useLayoutEffect( () => {
		const transcript = scrollNode?.querySelector( '[data-chat-transcript]' );
		if ( ! held.current || held.current.before === earlier || ! transcript ) return;
		const { id, top, refocus } = held.current;
		held.current = null;
		const hold = () => {
			const now = getMessageTop( scrollNode, id );
			if ( now !== undefined ) scrollNode?.scrollBy?.( { top: now - top, behavior: 'instant' } );
		};
		hold();
		// The button goes away with the first messages, so the keyboard moves on to them.
		if ( refocus && ! button.current ) {
			const first = scrollNode?.querySelector< HTMLElement >( `[data-message-id="${ firstId }"]` );
			if ( first ) {
				first.tabIndex = -1;
				first.focus( { preventScroll: true } );
			}
		}
		// Messages get their real height only once they're drawn, in the next frames.
		const observer = new ResizeObserver( hold );
		observer.observe( transcript );
		let frame = requestAnimationFrame( () => {
			frame = requestAnimationFrame( () => observer.disconnect() );
		} );
		return () => {
			cancelAnimationFrame( frame );
			observer.disconnect();
		};
	}, [ firstId, earlier, scrollNode ] );
	const loadPage = async () => {
		if ( ! earlier || loading ) return;
		const focused = document.activeElement === button.current;
		setLoading( true );
		setLoaded( false );
		try {
			await load( earlier, () => {
				const top = firstId ? getMessageTop( scrollNode, firstId ) : undefined;
				const { activeElement, body } = document;
				const refocus = focused && ( activeElement === button.current || activeElement === body );
				if ( ! reveal && firstId && top !== undefined ) {
					held.current = { id: firstId, top, refocus, before: earlier };
				}
			} );
			setLoaded( true );
		} catch ( error ) {
			toast.error( __( 'Couldn’t load earlier messages' ), { description: errorMessage( error ) } );
		} finally {
			setLoading( false );
		}
	};
	const attemptedReveal = useRef< { id: string; before: number; pages: number } >( null );
	const loadForReveal = useEffectEvent( loadPage );
	useEffect( () => {
		if ( ! reveal ) {
			attemptedReveal.current = null;
			return;
		}
		if ( ! earlier || loading ) return;
		const attempted = attemptedReveal.current;
		const pages = attempted?.id === reveal ? attempted.pages : 0;
		// The bot may never have answered, so this doesn't go through all of a long channel.
		if ( pages === 10 || ( pages && attempted?.before === earlier ) ) return;
		attemptedReveal.current = { id: reveal, before: earlier, pages: pages + 1 };
		void loadForReveal();
	}, [ reveal, earlier, loading ] );
	const filled = useRef< { before: number; pages: number } >( null );
	useEffect( () => {
		const pages = filled.current?.pages ?? 0;
		// A chat can have thousands of steps, so the button loads the rest.
		if ( ! few || reveal || ! earlier || loading || pages === 3 ) return;
		if ( filled.current?.before === earlier ) return;
		filled.current = { before: earlier, pages: pages + 1 };
		void loadForReveal();
	}, [ few, reveal, earlier, loading ] );
	const status = (
		<VisuallyHidden role="status">
			{ loaded ? __( 'Earlier messages loaded' ) : null }
		</VisuallyHidden>
	);
	if ( ! earlier ) return status;
	return (
		<>
			{ status }
			<Button
				ref={ button }
				className={ styles.earlier }
				loading={ loading }
				onClick={ () => void loadPage() }
			>
				{ __( 'Load earlier messages' ) }
			</Button>
		</>
	);
}

// A conversation a live site's agent keeps on the site, to read, follow and write in.
export function SiteConversationView( {
	siteId,
	conversationId,
	headerStart,
	hideHeader,
	headerBreadcrumbTarget,
	headerEndTarget,
	paused = false,
}: {
	siteId: string;
	conversationId: string;
	headerStart?: ReactNode;
	hideHeader?: boolean;
	headerBreadcrumbTarget?: HTMLElement | null;
	headerEndTarget?: HTMLElement | null;
	paused?: boolean;
} ) {
	const sites = useWorkspaceSites();
	const site = sites?.find( ( candidate ) => candidate.id === siteId );
	const query = useSiteConversation( site, conversationId, paused );
	const { data, isError, isFetching, refetch } = query;
	const siteExists = useSiteExists( siteId );
	const { live } = useWorkspaceSiteLists();
	const isCached = useIsSiteConversationCached( siteId, conversationId );
	const { channel, addedThread } = useConversationChannel( site, conversationId, data?.channelId );
	const linkedUrl = normalizeChannelSiteUrl( channel?.siteUrl );
	const showLinkedSite = linkedUrl && linkedUrl !== normalizeChannelSiteUrl( site?.url );
	const linkedSite = showLinkedSite
		? sites?.find( ( candidate ) => normalizeChannelSiteUrl( candidate.url ) === linkedUrl )
		: undefined;
	const connector = useConnector();
	const openSite = useOpenSite();
	const isChannel = !! channel && ( data?.isMain || channel.mainConversationId === conversationId );
	const mainChannelId = data?.isMain
		? data.channelId ?? channel?.id
		: isChannel
		? channel.id
		: undefined;
	const isThread = ! isChannel && !! ( channel || addedThread );
	const joinedThread = channel?.threads.find( ( thread ) => thread.id === conversationId );
	const threadChannelId =
		channel?.id ?? ( data?.viewer?.startsWith( 'user:' ) ? addedThread?.channelId : undefined );
	const channelName = channel?.name || __( 'Untitled channel' );
	const threadName =
		data?.title || joinedThread?.title || addedThread?.title || __( 'Untitled thread' );
	const openChannel = useOpenChannel();
	const navigate = useNavigate();
	const router = useRouter();
	const startThread = useStartChannelThread();
	const composer = useRef< ComposerHandle >( null );
	const replyingThread = useRef< { sourceId: string; threadId: string } | undefined >( undefined );
	const openMessageThread = ( target: ThreadTarget, thread?: Message[ 'thread' ] ) => {
		if ( thread ) {
			void navigate( {
				to: '/sites/$siteId/conversations/$conversationId',
				params: { siteId, conversationId: thread.id },
			} );
		} else {
			composer.current?.setThread( target );
		}
	};
	const [ openingChannel, setOpeningChannel ] = useState( false );
	const threadsButton = useRef< HTMLButtonElement >( null );
	const [ browsing, setBrowsing ] = useState< string >();
	const { sending, send, sendThreadReply, uploadFiles, answer } = useSendToSiteConversation(
		site,
		query
	);
	const agents = useConversationAgents( site );
	const findMissingAgents = useFindMissingAgents( site );
	const locale = useUserLocale() ?? navigator.language;
	const members = useSiteConversationMembers( site, conversationId, !! data );
	const reportsPolicies =
		!! ( data && 'fromChannel' in data ) &&
		!! members?.some( ( member ) => member.type === 'bot' && member.policySource !== undefined );
	const people = members?.filter( ( member ) => member.type === 'person' );
	const getRecipients = ( text: string, thread?: { id: string } ) =>
		replyRecipients(
			text,
			members,
			data,
			thread && data?.messages.find( ( message ) => message.id === thread.id )
		);
	const { data: preferences } = useUserPreferences();
	const { multiplayer, botStepMode = DEFAULT_BOT_STEP_MODE } = preferences ?? {};
	const sharedTranscript = !! multiplayer && !! ( data?.channelId || isChannel || isThread );
	const identifyPeople = sharedTranscript && data?.viewer !== undefined;
	const membersByKey = new Map( members?.map( ( member ) => [ memberKey( member ), member ] ) );
	const [ shownMember, setShownMember ] = useState< string >();
	const getAuthorActions: GetAuthorActions = ( { type, id, name } ) => {
		const mentionType = type === 'person' ? 'user' : 'bot';
		const key = memberKey( { type, id } );
		const canMention =
			key !== data?.viewer &&
			( type === 'person'
				? membersByKey.has( key )
				: agents?.some( ( agent ) => agent.id === id ) );
		return {
			mention: canMention
				? () => composer.current?.addMention( writeMention( mentionType, id, name ) )
				: undefined,
			showMember: membersByKey.has( key ) ? () => setShownMember( key ) : undefined,
		};
	};
	const approvals = useSiteApprovals( site, data );
	const [ scrollNode, setScrollNode ] = useState< HTMLDivElement | null >( null );
	const { prepareSend } = useAnchoredScroll( {
		scrollNode,
		sessionId: `${ siteId }/${ conversationId }`,
		content: `${ data?.messages.length }/${ sending
			.map( ( { id } ) => id )
			.join() }/${ approvals?.length }`,
		paused,
	} );
	const findAgent = ( id: string | undefined ) =>
		agents?.find( ( agent ) => agent.id === id ) ??
		site?.agents?.find( ( agent ) => agent.id === id );
	const findAuthor = ( type: 'person' | 'bot', id?: string ) => {
		if ( ! id ) return;
		const member = membersByKey.get( `${ type === 'person' ? 'user' : 'agent' }:${ id }` );
		if ( member ) return member;
		const agent = type === 'bot' ? findAgent( id ) : undefined;
		return agent && { name: agent.name, avatar: agent.icon };
	};
	const answers = new Map(
		data?.messages.flatMap( ( message ) =>
			message.role === 'user' && message.answerTo
				? ( [ [ message.answerTo, message ] ] as const )
				: []
		)
	);
	const openQuestions =
		data?.messages.filter(
			( message ) =>
				message.question?.state === 'open' &&
				! answers.has( message.id ) &&
				message.id !== data.origin?.message.id
		) ?? [];
	const requestWait = useRequestChatWait( site, conversationId, refetch );
	const isOwnMessage = ( { authorId }: Message ) =>
		!! authorId && data?.viewer === `user:${ authorId }`;
	const messageName = ( message: Message ) => {
		const person = message.role === 'user';
		const member = findAuthor(
			person ? 'person' : 'bot',
			person ? message.authorId : message.agent
		);
		const own = isOwnMessage( message );
		return person
			? message.author || member?.name || ( own ? __( 'You' ) : __( 'Unknown person' ) )
			: message.author || member?.name || message.agent || __( 'Bot' );
	};
	const origin = multiplayer && isThread ? data?.origin : undefined;
	// The message a thread started from shows above it.
	const shown =
		data?.messages.filter( ( row ) => ! row.step && row.id !== origin?.message.id ) ?? [];
	const steps = useMemo(
		() => groupBotSteps( multiplayer ? data?.messages ?? [] : [], data ?? {} ),
		[ data, multiplayer ]
	);
	// A stale cached transcript can still show a run that ended while the chat was away.
	const refreshingOnOpen = isFetching && ! query.isFetchedAfterMount;
	useReloadPreviewAfterBotRun(
		siteId,
		paused || ! multiplayer ? undefined : data,
		steps,
		refreshingOnOpen
	);
	const renderSteps = ( after: string ) =>
		steps.standalone
			.get( after )
			?.map( ( group ) => <BotSteps key={ group.id } group={ group } mode={ botStepMode } /> );
	// A thread already links to the channel it's in.
	const sentFromElsewhere = ( { sentFrom }: Message ) =>
		multiplayer &&
		sentFrom?.conversationId !== conversationId &&
		sentFrom?.conversationId !== origin?.conversationId
			? sentFrom
			: undefined;
	// What a bot sent to this conversation, or to a thread that starts here, is already in view.
	const sentElsewhere = ( { sentTo }: Message ) =>
		( multiplayer && sentTo ? sentTo : [] ).filter(
			( to ) =>
				to.conversationId !== conversationId &&
				! data?.messages.some( ( { id } ) => id === to.messageId )
		);
	const originSentFrom = origin && sentFromElsewhere( origin.message );
	const hash = useLocation( { select: ( location ) => location.hash } );
	const linkedRun = multiplayer && hash.startsWith( 'run-' ) ? hash.slice( 4 ) : undefined;
	const linkedId = multiplayer && hash.startsWith( 'message-' ) ? hash.slice( 8 ) : undefined;
	const linkedMessage =
		linkedRun || linkedId
			? data?.messages.find(
					( { id, runId, step } ) => ! step && ( linkedRun ? runId === linkedRun : id === linkedId )
			  )?.id
			: undefined;
	const [ unansweredRun, setUnansweredRun ] = useState< string >();
	// While the bot is still working, its answer will show at the end, where the conversation opens.
	if ( linkedRun && ! linkedMessage && data?.activeAgents?.length && unansweredRun !== linkedRun ) {
		setUnansweredRun( linkedRun );
	}
	const target = linkedRun && linkedRun === unansweredRun ? undefined : linkedRun ?? linkedId;
	useMessageNavigation( {
		sessionId: conversationId,
		messageId: target && linkedMessage,
		scrollNode,
		loaded: ! paused,
	} );
	const draftKey = `site-conversation:${ siteId }/${ conversationId }`;
	const [ unanswered, setUnanswered ] = useState< { key: string; id: string } >();
	const latestSend = useRef< string | undefined >( undefined );
	const [ fileError, setFileError ] = useState< { key: string; message: string } >();
	const answerInFlight = useRef( false );
	const [ pendingAnswer, setPendingAnswer ] = useState< string >();
	const [ acceptedAnswer, setAcceptedAnswer ] = useState< string >();
	const answerKey = ( id: string ) => `${ draftKey }/${ id }`;
	const modernStatus =
		data?.waitingAgents !== undefined ||
		data?.activity !== undefined ||
		data?.offlineAgents !== undefined ||
		data?.needsYouAgents !== undefined;
	const needsYouAgents = [
		...( data?.needsYouAgents ?? [] ),
		...openQuestions
			.filter( ( { id } ) => acceptedAnswer !== answerKey( id ) )
			.map( ( message ) => message.agent || data?.agentId || '' ),
		...( approvals ?? [] )
			.filter( ( approval ) => approval.canApprove || approval.canDecline )
			.map( ( approval ) => approval.agent || data?.agentId || '' ),
	];
	// A direct channel's bot always answers, and so does the bot of a chat outside channels.
	const directBotChat = channel?.direct
		? !! members?.some( ( member ) => member.type === 'bot' && member.canChat !== false )
		: !! data?.agentId && ! ( data.channelId || data.isMain || isChannel || isThread );
	const repliesInThread = isChannel && channel?.effectiveBotReplies === 'per-message';
	const sendingToBot = sending.some( ( { arrived, mentions } ) => {
		if ( data?.activeAgents === undefined ) return true;
		if ( arrived || repliesInThread ) return false;
		return (
			directBotChat ||
			mentions.some( ( { type, id } ) => {
				if ( type !== 'agent' ) return false;
				const member = membersByKey.get( `agent:${ id }` );
				return member?.type === 'bot'
					? member.canChat !== false
					: agents?.some( ( agent ) => agent.id === id );
			} )
		);
	} );
	const privateWaitAccess = useWaitBotAccess(
		! data?.channelId && ! isError ? site : undefined,
		( data?.waitingAgents ?? [] ).flatMap( ( { agent } ) => {
			const member = membersByKey.get( `agent:${ agent }` );
			return member?.type === 'bot' && member.canChat !== undefined ? [] : [ agent ];
		} )
	);
	const canControlWait = ( agent: string ) => {
		const member = membersByKey.get( `agent:${ agent }` );
		return (
			! isError &&
			! paused &&
			( data?.viewer === undefined || !! data.viewer?.startsWith( 'user:' ) ) &&
			( member?.type === 'bot' && member.canChat !== undefined
				? member.canChat
				: privateWaitAccess.has( agent ) )
		);
	};
	const answerAgent = ( message: Message ) =>
		data && 'fromChannel' in data ? message.agent || data.agentId : data?.agentId || message.agent;
	const canAnswer = ( message: Message ) => {
		const agent = answerAgent( message );
		const bot = agent && membersByKey.get( `agent:${ agent }` );
		return (
			!! agent &&
			( data?.viewer === undefined || !! data.viewer?.startsWith( 'user:' ) ) &&
			! ( bot && bot.type === 'bot' && bot.canChat === false )
		);
	};
	const textQuestion = openQuestions
		.filter(
			( message ) =>
				message.question?.allow_text &&
				canAnswer( message ) &&
				acceptedAnswer !== answerKey( message.id )
		)
		.at( -1 );
	const textQuestionAgent = textQuestion && answerAgent( textQuestion );
	const answering = pendingAnswer === draftKey;
	const sendAnswer = async (
		message: Message,
		text: string,
		attachments: ComposerAttachment[] = []
	) => {
		const agent = answerAgent( message );
		const question = message.question;
		if (
			answerInFlight.current ||
			! agent ||
			! question ||
			! canAnswer( message ) ||
			acceptedAnswer === answerKey( message.id )
		) {
			throw new Error( __( 'This question is no longer open.' ) );
		}
		answerInFlight.current = true;
		setPendingAnswer( draftKey );
		try {
			if ( attachments.length > question.max_files ) {
				throw new Error(
					question.max_files
						? sprintf(
								_n(
									'You can attach up to %d file to this answer.',
									'You can attach up to %d files to this answer.',
									question.max_files
								),
								question.max_files
						  )
						: __( 'This answer can’t include files.' )
				);
			}
			const files = attachments.length ? await uploadFiles( attachments, agent ) : undefined;
			await answer( agent, {
				text,
				mentions: [],
				...( files && { files } ),
				answer: { messageId: message.id, ...( question.taskId && { taskId: question.taskId } ) },
			} );
			setAcceptedAnswer( answerKey( message.id ) );
		} catch ( error ) {
			toast.error( __( 'Couldn’t send the message' ), { description: getErrorMessage( error ) } );
			throw error;
		} finally {
			answerInFlight.current = false;
			setPendingAnswer( undefined );
		}
	};
	// A note stays on the preview until the conversation has it, so it's sent again from there.
	const onSend = async (
		prompt: string,
		thread?: ThreadTarget,
		onNoteArrived?: () => void,
		attachments?: ComposerAttachment[]
	) => {
		const mentions = getMentions( prompt );
		const blockedBots = multiplayer
			? members?.filter(
					( member ) =>
						member.type === 'bot' &&
						member.canChat === false &&
						mentions.some( ( mention ) => mention.type === 'agent' && mention.id === member.id )
			  ) ?? []
			: [];
		if ( blockedBots.length ) {
			toast.info(
				sprintf(
					/* translators: %s: names of mentioned bots, separated by commas. */
					__( '%s can’t answer you' ),
					blockedBots.map( ( bot ) => bot.name ).join( ', ' )
				),
				{ description: __( 'Ask a site admin for access.' ) }
			);
		}
		if ( multiplayer ) {
			const asked = mentions.filter(
				( { type, id } ) => type === 'agent' && ! blockedBots.some( ( bot ) => bot.id === id )
			);
			const names = new Map(
				asked.map( ( { id } ) => [ id, findAuthor( 'bot', id )?.name || id ] )
			);
			void findMissingAgents( [ ...names.keys() ] ).then( ( missing ) => {
				if ( ! missing.length ) return;
				toast.info(
					sprintf(
						/* translators: %s: names of mentioned bots, separated by commas. */
						__( '%s can’t answer' ),
						missing.map( ( id ) => names.get( id ) ).join( ', ' )
					),
					{ description: __( 'No longer on this site, or you lost access.' ) }
				);
			} );
		}
		const message = { text: prompt.replace( mentionPattern, '@$1' ), mentions };
		// The site says at once that nobody will answer, but only ends this request after the answers.
		const postDirectly =
			reportsPolicies &&
			! members?.some(
				( member ) => member.type === 'bot' && member.policy.respond === 'always'
			) &&
			! getRecipients( prompt, thread ).length;
		const id = crypto.randomUUID();
		latestSend.current = id;
		setUnanswered( undefined );
		const report = ( responders: string[] | undefined, history: Message[] ) => {
			if (
				latestSend.current === id &&
				shouldShowNoBotAsked( responders, members, mentions, history, data?.viewer )
			)
				setUnanswered( { key: draftKey, id } );
		};
		const post = async () => {
			const files = attachments?.length ? await uploadFiles( attachments ) : undefined;
			const turn = files ? { ...message, files } : message;
			if ( ! thread ) {
				prepareSend( id );
				const responders = await send( id, turn, onNoteArrived, postDirectly );
				report( responders, [
					...( data?.origin ? [ data.origin.message ] : [] ),
					...( data?.messages ?? [] ),
				] );
				onNoteArrived?.();
				return;
			}
			if ( ! site || ! channel ) throw new Error( __( 'This channel is no longer available.' ) );
			const known = replyingThread.current;
			const threadId = await startThread(
				site,
				channel,
				conversationId,
				thread.id,
				known?.sourceId === thread.id ? known.threadId : undefined
			);
			replyingThread.current = { sourceId: thread.id, threadId };
			await sendThreadReply(
				threadId,
				turn,
				( error ) =>
					toast.error( __( 'No answer from the site' ), { description: getErrorMessage( error ) } ),
				report,
				postDirectly
			);
		};
		return post().catch( ( error: unknown ) => {
			const arrived = error instanceof SendError && error.arrived;
			if ( attachments?.length && ! arrived ) throw error;
			if ( ! isCached() ) return;
			if ( arrived ) onNoteArrived?.();
			// The text goes back in the composer, unless the next message is already there.
			// Another failed message, of any chat, can be on its way to a composer.
			const keepsText =
				! arrived &&
				! onNoteArrived &&
				( hasComposerDraft( draftKey ) || !! pendingComposerDraftSlot.getSnapshot() );
			showToast( {
				// Each unsent message needs its own notice to be sent again from.
				id: keepsText ? id : undefined,
				intent: 'error',
				title: arrived ? __( 'No answer from the site' ) : __( 'Couldn’t send the message' ),
				description: getErrorMessage( error ),
				action: keepsText
					? {
							label: __( 'Try again' ),
							onClick: async () => {
								if ( ! isCached() ) return;
								if ( error instanceof SendError && ( await error.checkArrived() ) ) return;
								if ( ! isCached() ) return;
								void onSend( prompt, thread );
							},
					  }
					: undefined,
			} );
			if ( ! arrived && ! keepsText && ! onNoteArrived ) {
				// Saved as well, as a composer that isn't on screen may only show after a reload.
				saveComposerDraft( draftKey, { text: prompt, thread, attachments: [] } );
				pendingComposerDraftSlot.set( { draftKey, text: prompt, thread } );
			}
		} );
	};
	const sendNotes = useEffectEvent( ( noteIds?: string[] ) => {
		const notes = getSiteAnnotations( siteId ).notes.filter(
			( note ) =>
				( ! noteIds || noteIds.includes( note.id ) ) && note.comment.trim() && ! note.images.length
		);
		if ( ! notes.length ) return;
		const text = notes
			.map( ( note ) =>
				[ note.comment.trim(), describeTarget( note ), getPageUrl( note, site ) ]
					.filter( Boolean )
					.join( '\n' )
			)
			.join( '\n\n' );
		// Notes can be added again once this one is in the conversation, while bots still answer it.
		return new Promise< void >( ( resolve ) => {
			void onSend( text, undefined, () => {
				removeAnnotations(
					siteId,
					notes.map( ( note ) => note.id )
				);
				resolve();
			} ).finally( resolve );
		} );
	} );
	const canSendNotes = !! ( hideHeader && site && data );
	useEffect( () => {
		if ( ! canSendNotes ) return;
		return subscribeAnnotationSend(
			siteId,
			( { noteIds } ) => sendNotes( noteIds ),
			conversationId
		);
	}, [ canSendNotes, siteId, conversationId ] );
	const unreadable =
		isError ||
		siteExists === false ||
		( ! site && live.isError ) ||
		( !! site && ! site.agents?.length && ! site.hasChannels );
	const error = unreadable ? (
		<div className={ sessionStyles.loadError } role="alert">
			<span>
				{ query.error instanceof NoAccessError
					? __( 'You don’t have access to this conversation.' )
					: data
					? __( 'New messages could not load from the site.' )
					: isChannel
					? __( 'This channel could not load from the site.' )
					: isThread
					? __( 'This thread could not load from the site.' )
					: __( 'This conversation could not load from the site.' ) }
			</span>
			{ isError ? (
				<Button loading={ isFetching } onClick={ () => void refetch() }>
					{ __( 'Retry' ) }
				</Button>
			) : null }
		</div>
	) : null;

	const breadcrumb = site && ( channel || isThread ) && (
		<div className={ styles.breadcrumb }>
			<ChevronRightIcon aria-hidden="true" />
			{ ! channel ? null : isChannel ? (
				<span aria-current="page">{ channelName }</span>
			) : channel.mainConversationId ? (
				<Link
					to="/sites/$siteId/conversations/$conversationId"
					params={ { siteId, conversationId: channel.mainConversationId } }
				>
					{ channelName }
				</Link>
			) : (
				<ToolbarButton
					loading={ openingChannel }
					onClick={ async () => {
						setOpeningChannel( true );
						const { href } = router.state.location;
						try {
							const id = await openChannel( site, channel );
							if ( router.state.location.href !== href ) return;
							await navigate( {
								to: '/sites/$siteId/conversations/$conversationId',
								params: { siteId, conversationId: id },
							} );
						} catch ( error ) {
							toast.error( __( 'Couldn’t open the channel' ), {
								description: errorMessage( error ),
							} );
						} finally {
							setOpeningChannel( false );
						}
					} }
				>
					<span>{ channelName }</span>
				</ToolbarButton>
			) }
			{ isThread && (
				<>
					{ channel && <ChevronRightIcon aria-hidden="true" /> }
					<span aria-current="page">{ threadName }</span>
				</>
			) }
		</div>
	);
	const linkedName = linkedSite?.liveRemote
		? getRemoteSiteName( linkedSite.liveRemote.site )
		: linkedSite
		? getSiteDisplayName( linkedSite.name )
		: channel?.siteUrl ?? undefined;
	const renderMembers = ( close: () => void, member?: string ) =>
		data &&
		site && (
			<SiteMembersDialog
				site={ site }
				conversationId={ conversationId }
				channelId={ mainChannelId }
				channelName={ mainChannelId ? channelName : undefined }
				threadOf={ mainChannelId ? undefined : data.channelId }
				viewer={ data.viewer }
				agentId={ data.agentId }
				showBotAccess={ !! multiplayer }
				member={ member }
				onClose={ close }
			/>
		);
	const headerEnd = (
		<div className={ styles.headerEnd } data-conversation-actions>
			{ showLinkedSite && (
				<ToolbarButton
					aria-label={ linkedName }
					title={ linkedName }
					onClick={ () =>
						linkedSite ? openSite( linkedSite ) : void connector.openExternalUrl( linkedUrl )
					}
				>
					<GlobeIcon data-icon="inline-start" aria-hidden="true" />
					<span>{ linkedName }</span>
				</ToolbarButton>
			) }
			{ site && channel && isChannel && (
				<>
					<ToolbarButton
						ref={ threadsButton }
						aria-label={ __( 'Threads' ) }
						title={ __( 'Threads' ) }
						onClick={ () => setBrowsing( conversationId ) }
					>
						<MessageSquareTextIcon data-icon="inline-start" aria-hidden="true" />
						<span>{ __( 'Threads' ) }</span>
					</ToolbarButton>
					<ChannelActions
						key={ `${ site.id }/${ channel.id }` }
						site={ site }
						channel={ channel }
					/>
					{ browsing === conversationId && (
						<ChannelThreads
							site={ site }
							channelId={ channel.id }
							findAuthor={ findAuthor }
							returnFocus={ threadsButton }
							onClose={ () => setBrowsing( undefined ) }
						/>
					) }
				</>
			) }
			{ site && ! isChannel && data && threadChannelId && (
				<ThreadActions
					key={ conversationId }
					site={ site }
					channelId={ threadChannelId }
					standalone={ ! channel }
					viewer={ data.viewer }
					thread={ {
						id: conversationId,
						title: threadName,
						updatedAt: data.updatedAt ?? joinedThread?.updatedAt,
						access: ( joinedThread ?? addedThread )?.access,
					} }
					joined={ !! joinedThread }
				/>
			) }
			{ ( steps.byReply.size > 0 || steps.standalone.size > 0 ) && <BotStepPicker /> }
			{ data && site ? <MembersButton>{ renderMembers }</MembersButton> : null }
		</div>
	);

	return (
		<SessionFrame
			header={
				hideHeader ? undefined : (
					<SessionHeader
						start={ headerStart }
						site={ site }
						live
						context={ breadcrumb }
						end={ headerEnd }
					/>
				)
			}
			scrollRef={ setScrollNode }
			composer={
				data ? (
					<div
						className={ clsx( sessionStyles.column, sessionStyles.composerColumn ) }
						inert={ answering }
					>
						<BotStatusLine
							key={ draftKey }
							status={
								modernStatus && ( multiplayer || ! data.channelId )
									? { ...data, needsYouAgents }
									: {
											activeAgents: data.activeAgents?.filter(
												( id ) => ! needsYouAgents.includes( id ) && ! needsYouAgents.includes( '' )
											),
											nextAgents: data.nextAgents,
									  }
							}
							name={ ( id ) => findAuthor( 'bot', id )?.name || id || __( 'A bot' ) }
							locale={ locale }
							sending={ sendingToBot && ! needsYouAgents.length }
							canChat={ canControlWait }
							requestWait={ requestWait }
							onLeave={ () => composer.current?.focus() }
						/>
						<Composer
							ref={ composer }
							noBotAsked={ unanswered?.key === draftKey }
							siteFiles
							fallbackNotice={
								fileError?.key === draftKey
									? {
											role: 'alert',
											icon: PaperclipIcon,
											message: fileError.message,
											onDismiss: () => setFileError( undefined ),
									  }
									: undefined
							}
							ariaLabel={
								data.isMain
									? __( 'Message this channel' )
									: data.channelId
									? __( 'Message this thread' )
									: __( 'Message this conversation' )
							}
							draftKey={ draftKey }
							// The site picks the model, and which of its agents answer.
							siteAgent={ data.agentId ? { agentId: data.agentId } : undefined }
							model={ getDefaultAiModel( DEFAULT_PROVIDER_ID ) }
							bots={ agents }
							people={ people }
							environment="live"
							busy={ false }
							placeholder={
								textQuestionAgent
									? sprintf(
											/* translators: %s: name of the bot that asked a question. */
											__( 'Answer %s' ),
											findAuthor( 'bot', textQuestionAgent )?.name || textQuestionAgent
									  )
									: __( 'Message everyone, or @ someone' )
							}
							onSend={ async ( prompt, options ) => {
								setFileError( undefined );
								if ( answering ) throw new Error( __( 'Sending answer…' ) );
								// A message to someone else is not an answer.
								const answersQuestion = getMentions( prompt ).every(
									( { type, id } ) => type === 'agent' && id === textQuestionAgent
								);
								if ( ! options?.thread && textQuestion && answersQuestion ) {
									return sendAnswer(
										textQuestion,
										prompt.replace( mentionPattern, '@$1' ),
										options?.siteAttachments
									);
								}
								if ( options?.siteAttachments?.length ) {
									try {
										// Once the chat has the message, the composer is free while the bot answers.
										await new Promise< void >( ( resolve, reject ) => {
											onSend( prompt, options.thread, resolve, options.siteAttachments ).then(
												() => resolve(),
												reject
											);
										} );
									} catch ( error ) {
										setFileError( {
											key: draftKey,
											message: getErrorMessage( error ) || __( 'Couldn’t send the message.' ),
										} );
										throw error;
									}
									return;
								}
								const sent = onSend( prompt, options?.thread );
								// The composer is free for the next message while the agents answer this one.
								if ( options?.thread ) await sent;
							} }
							onInterrupt={ async () => undefined }
						/>
					</div>
				) : undefined
			}
		>
			{ hideHeader && headerBreadcrumbTarget && createPortal( breadcrumb, headerBreadcrumbTarget ) }
			{ hideHeader && headerEndTarget && createPortal( headerEnd, headerEndTarget ) }
			{ data ? (
				<div
					data-chat-transcript
					className={ clsx( sessionStyles.column, sessionStyles.conversationSpacing ) }
				>
					<AuthorActionsContext value={ multiplayer ? getAuthorActions : undefined }>
						<div className={ conversationStyles.root }>
							{ origin && (
								<>
									<ThreadOrigin
										own={ identifyPeople && isOwnMessage( origin.message ) }
										text={ origin.message.text }
										files={ origin.message.files }
										author={ {
											type: origin.message.role === 'user' ? 'person' : 'bot',
											id:
												origin.message.role === 'user'
													? origin.message.authorId
													: origin.message.agent,
											name: messageName( origin.message ),
											avatar: findAuthor(
												origin.message.role === 'user' ? 'person' : 'bot',
												origin.message.role === 'user'
													? origin.message.authorId
													: origin.message.agent
											)?.avatar,
										} }
										above={
											site && originSentFrom && <SentFrom site={ site } from={ originSentFrom } />
										}
									/>
									<div className={ threadStyles.replyDivider }>
										{ replyCountLabel( origin.replyCount ) }
									</div>
								</>
							) }
							{ site && (
								<EarlierMessages
									key={ `${ siteId }/${ conversationId }` }
									site={ site }
									conversationId={ conversationId }
									earlier={ data.earlier }
									firstId={ shown[ 0 ]?.id }
									scrollNode={ scrollNode }
									reveal={ linkedMessage ? undefined : target }
									few={ shown.length < 10 && data.messages.some( ( { step } ) => step ) }
								/>
							) }
							{ renderSteps( '' ) }
							{ origin && renderSteps( origin.message.id ) }
							{ groupMessages( shown, identifyPeople ).map( ( [ first, ...rest ] ) => {
								const person = first.role === 'user';
								const own = isOwnMessage( first );
								const peer = person && identifyPeople && ! own;
								const bot = ! person && sharedTranscript;
								const member = membersByKey.get(
									person ? `user:${ first.authorId }` : `agent:${ first.agent }`
								);
								const agent = person ? undefined : findAgent( first.agent );
								const name = messageName( first );
								return (
									<div
										key={ first.id }
										className={ conversationStyles.speakerGroup }
										data-speaker={ first.role }
									>
										{ peer || bot ? (
											<AuthorMenu
												author={ {
													type: peer ? 'person' : 'bot',
													id: peer ? first.authorId : first.agent,
													name,
												} }
												className={ clsx( styles.name, threadStyles.speakerName ) }
											>
												<MemberName
													member={ {
														type: peer ? 'person' : 'bot',
														name,
														avatar: member?.avatar || agent?.icon,
													} }
												/>
											</AuthorMenu>
										) : person && ! identifyPeople && first.author ? (
											<span className={ styles.author }>{ first.author }</span>
										) : null }
										{ [ first, ...rest ].map( ( message ) => {
											const { id, role, text, thread, files, question } = message;
											const sentFrom = sentFromElsewhere( message );
											const threadAction =
												multiplayer && isChannel
													? {
															open: !! thread,
															run: () => openMessageThread( { id, name, text }, thread ),
													  }
													: undefined;
											return (
												<Fragment key={ id }>
													{ site && sentFrom && <SentFrom site={ site } from={ sentFrom } /> }
													{ steps.byReply.has( id ) && (
														<BotSteps group={ steps.byReply.get( id )! } mode={ botStepMode } />
													) }
													{ role === 'user' ? (
														<UserTurn
															entryId={ id }
															showActions
															authorName={ sharedTranscript ? name : undefined }
															peer={ peer }
															files={ files }
															text={ text }
															threadAction={ threadAction }
														/>
													) : question ? (
														<SiteQuestion
															key={ answerKey( id ) }
															message={ { ...message, question } }
															answer={ answers.get( id ) }
															accepted={ acceptedAnswer === answerKey( id ) }
															sending={ answering }
															onSend={
																canAnswer( message )
																	? ( text, attachments ) => {
																			void sendAnswer( message, text, attachments ).catch(
																				() => undefined
																			);
																	  }
																	: undefined
															}
															onWrite={
																textQuestion?.id === id
																	? () => composer.current?.focus()
																	: undefined
															}
														/>
													) : (
														<AssistantText
															entryId={ id }
															text={ text }
															messageText={ text }
															files={ files }
															copyText={ text }
															threadAction={ threadAction }
															authorName={ sharedTranscript ? name : undefined }
															agentName={
																! bot && id === first.id ? agent?.name || first.agent : undefined
															}
														/>
													) }
													{ site &&
														sentElsewhere( message ).map( ( to ) => (
															<SentTo
																key={ to.id }
																site={ site }
																to={ to }
																sender={
																	to.runId === message.runId
																		? undefined
																		: findAgent( to.agent )?.name || to.agent
																}
															/>
														) ) }
													{ multiplayer && thread && (
														<ThreadLink
															siteId={ siteId }
															thread={ thread }
															leading={ peer || bot }
															findAuthor={ findAuthor }
															locale={ locale }
														/>
													) }
													{ renderSteps( id ) }
												</Fragment>
											);
										} ) }
									</div>
								);
							} ) }
							{ site &&
								approvals?.map( ( approval ) => (
									<ApprovalCard key={ approval.id } site={ site } approval={ approval } />
								) ) }
							{ sending
								.filter( ( message ) => ! message.arrived )
								.map( ( { id, text, files } ) => (
									<div key={ id } className={ conversationStyles.speakerGroup } data-speaker="user">
										<UserTurn
											entryId={ id }
											showActions={ false }
											files={ files }
											text={ text }
											authorName={ sharedTranscript ? __( 'You' ) : undefined }
										/>
									</div>
								) ) }
						</div>
					</AuthorActionsContext>
				</div>
			) : unreadable ? null : (
				<div className={ clsx( sessionStyles.column, sessionStyles.conversationSpacing ) }>
					<StartingActivity label={ __( 'Loading' ) } />
				</div>
			) }
			{ error }
			{ shownMember && renderMembers( () => setShownMember( undefined ), shownMember ) }
		</SessionFrame>
	);
}
