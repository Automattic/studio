import { getMentions, mentionPattern } from '@studio/agent/protocol/bot-mention';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { Button, ToolbarButton } from '@studio/ds';
import { ChevronRightIcon, GlobeIcon, MessageSquareTextIcon } from '@studio/ds/icons';
import { DEFAULT_PROVIDER_ID, getDefaultAiModel, normalizeChannelSiteUrl } from '@studio/providers';
import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { __, _n, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	Fragment,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
	type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { errorMessage, showToast, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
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
	SendError,
	useConversationAgents,
	useConversationChannel,
	useOpenChannel,
	useSendToSiteConversation,
	useSiteConversation,
	useIsSiteConversationCached,
	useLoadEarlierMessages,
	useStartChannelThread,
} from '@/data/queries/use-site-conversations';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { getSiteDisplayName } from '@/data/site-display-name';
import { useOpenSite } from '@/data/use-open-site';
import {
	getSiteAnnotations,
	removeAnnotations,
	subscribeAnnotationSend,
} from '@/features/annotations';
import { AssistantText, UserTurn } from '@/features/chats/session-view/conversation/message';
import conversationStyles from '@/features/chats/session-view/conversation/style.module.css';
import { StartingActivity } from '@/features/chats/session-view/conversation/trace';
import { SessionFrame } from '@/features/chats/session-view/session-frame';
import { SessionHeader } from '@/features/chats/session-view/session-header';
import sessionStyles from '@/features/chats/session-view/style.module.css';
import { useAnchoredScroll } from '@/features/chats/session-view/use-anchored-scroll';
import { Composer, hasComposerDraft, pendingComposerDraftSlot } from '@/features/composer';
import { ApprovalCard } from './approval-card';
import { ChannelActions } from './channel-actions';
import { ChannelThreads } from './channel-threads';
import { MemberName } from './member-name';
import { ThreadActions } from './thread-actions';
import { MembersButton, MembersDialog } from './members';
import styles from './style.module.css';
import type { SiteConversation, SiteDetails } from '@/data/core';

function SiteMembersDialog( {
	site,
	conversationId,
	channelId,
	threadOf,
	agentId,
	viewer,
	showBotAccess,
	onClose,
}: {
	site: SiteDetails;
	conversationId: string;
	channelId?: string;
	threadOf?: string;
	agentId?: string;
	viewer?: string | null;
	showBotAccess: boolean;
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
			showBotAccess={ showBotAccess }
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
}: {
	siteId: string;
	leading: boolean;
	thread: NonNullable< Message[ 'thread' ] >;
} ) {
	const date = new Date( thread.updatedAt ?? '' );
	return (
		<Link
			className={ styles.threadLink }
			data-leading={ leading || undefined }
			to="/sites/$siteId/conversations/$conversationId"
			params={ { siteId, conversationId: thread.id } }
		>
			<span>{ thread.title || __( 'Untitled thread' ) }</span>
			<span className={ styles.threadDetails }>
				{ sprintf(
					/* translators: %d: number of messages in the thread. */
					_n( '%d message', '%d messages', thread.messageCount ),
					thread.messageCount
				) }
				{ Number.isFinite( date.getTime() ) && (
					<>
						{ ' ' }
						·{ ' ' }
						<time dateTime={ date.toISOString() }>
							{ new Intl.DateTimeFormat( undefined, {
								dateStyle: 'medium',
								timeStyle: 'short',
							} ).format( date ) }
						</time>
					</>
				) }
			</span>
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

const getMessageTop = ( scrollNode: HTMLElement | null, id: string ) =>
	scrollNode?.querySelector( `[data-message-id="${ id }"]` )?.getBoundingClientRect().top;

function EarlierMessages( {
	site,
	conversationId,
	earlier,
	firstId,
	scrollNode,
}: {
	site: SiteDetails;
	conversationId: string;
	earlier?: number;
	firstId?: string;
	scrollNode: HTMLElement | null;
} ) {
	const load = useLoadEarlierMessages( site, conversationId );
	const [ loading, setLoading ] = useState( false );
	const held = useRef< { id: string; top: number } | null >( null );
	// What someone was reading stays in place when messages appear above it.
	useLayoutEffect( () => {
		const transcript = scrollNode?.querySelector( '[data-chat-transcript]' );
		if ( ! held.current || held.current.id === firstId || ! transcript ) return;
		const { id, top } = held.current;
		held.current = null;
		const hold = () => {
			const now = getMessageTop( scrollNode, id );
			if ( now !== undefined ) scrollNode?.scrollBy?.( { top: now - top, behavior: 'instant' } );
		};
		hold();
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
	}, [ firstId, scrollNode ] );
	if ( ! earlier ) return null;
	return (
		<Button
			className={ styles.earlier }
			loading={ loading }
			onClick={ async () => {
				setLoading( true );
				try {
					await load( earlier, () => {
						const top = firstId ? getMessageTop( scrollNode, firstId ) : undefined;
						if ( firstId && top !== undefined ) held.current = { id: firstId, top };
					} );
				} catch ( error ) {
					toast.error( __( 'Couldn’t load earlier messages' ), {
						description: errorMessage( error ),
					} );
				} finally {
					setLoading( false );
				}
			} }
		>
			{ __( 'Load earlier messages' ) }
		</Button>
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
	const query = useSiteConversation( site, conversationId );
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
	const startingThreads = useRef( new Set< string >() );
	const openMessageThread = async ( messageId: string, thread?: Message[ 'thread' ] ) => {
		if ( ! site || ! channel ) return;
		const key = `${ conversationId }/${ messageId }`;
		if ( startingThreads.current.has( key ) ) return;
		startingThreads.current.add( key );
		const { href } = router.state.location;
		try {
			const id = thread?.id ?? ( await startThread( site, channel, conversationId, messageId ) );
			if ( router.state.location.href !== href ) return;
			await navigate( {
				to: '/sites/$siteId/conversations/$conversationId',
				params: { siteId, conversationId: id },
			} );
		} catch ( error ) {
			toast.error( __( 'Couldn’t start the thread' ), { description: errorMessage( error ) } );
		} finally {
			startingThreads.current.delete( key );
		}
	};
	const [ openingChannel, setOpeningChannel ] = useState( false );
	const threadsButton = useRef< HTMLButtonElement >( null );
	const [ browsing, setBrowsing ] = useState< string >();
	const { sending, send } = useSendToSiteConversation( site, query );
	const agents = useConversationAgents( site );
	const members = useSiteConversationMembers( site, conversationId, !! data );
	const people = members?.filter( ( member ) => member.type === 'person' );
	const multiplayer = useUserPreferences().data?.multiplayer;
	const sharedTranscript = !! multiplayer && !! ( data?.channelId || isChannel || isThread );
	const identifyPeople = sharedTranscript && data?.viewer !== undefined;
	const membersByKey = new Map( members?.map( ( member ) => [ memberKey( member ), member ] ) );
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
	const draftKey = `site-conversation:${ siteId }/${ conversationId }`;
	const onSend = async ( prompt: string ) => {
		const id = crypto.randomUUID();
		prepareSend( id );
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
		// The composer is free for the next message while the agents answer this one.
		return send( id, { text: prompt.replace( mentionPattern, '@$1' ), mentions } ).catch(
			( error: unknown ) => {
				if ( ! isCached() ) return;
				const arrived = error instanceof SendError && error.arrived;
				// The text goes back in the composer, unless the next message is already there.
				// Another failed message, of any chat, can be on its way to a composer.
				const keepsText =
					! arrived &&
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
									void onSend( prompt );
								},
						  }
						: undefined,
				} );
				if ( ! arrived && ! keepsText ) {
					pendingComposerDraftSlot.set( { draftKey, text: prompt } );
				}
			}
		);
	};
	const sendNotes = useEffectEvent( ( noteIds?: string[] ) => {
		const notes = getSiteAnnotations( siteId ).notes.filter(
			( note ) => ( ! noteIds || noteIds.includes( note.id ) ) && note.comment.trim()
		);
		if ( ! notes.length ) return;
		const text = notes
			.map( ( note ) =>
				[ note.comment.trim(), note.url || note.path ].filter( Boolean ).join( '\n' )
			)
			.join( '\n\n' );
		return onSend( text ).then( () =>
			removeAnnotations(
				siteId,
				notes.map( ( note ) => note.id )
			)
		);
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
				{ data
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
					} }
					joined={ !! joinedThread }
				/>
			) }
			{ data && site ? (
				<MembersButton>
					{ ( close ) => (
						<SiteMembersDialog
							site={ site }
							conversationId={ conversationId }
							channelId={ mainChannelId }
							threadOf={ mainChannelId ? undefined : data.channelId }
							viewer={ data.viewer }
							agentId={ data.agentId }
							showBotAccess={ !! multiplayer }
							onClose={ close }
						/>
					) }
				</MembersButton>
			) : null }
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
					<div className={ clsx( sessionStyles.column, sessionStyles.composerColumn ) }>
						<Composer
							textOnly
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
							placeholder={ __( 'Message everyone, or @ someone' ) }
							onSend={ async ( prompt ) => {
								void onSend( prompt );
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
					<div className={ conversationStyles.root }>
						{ site && (
							<EarlierMessages
								key={ `${ siteId }/${ conversationId }` }
								site={ site }
								conversationId={ conversationId }
								earlier={ data.earlier }
								firstId={ data.messages[ 0 ]?.id }
								scrollNode={ scrollNode }
							/>
						) }
						{ groupMessages( data.messages, identifyPeople ).map( ( [ first, ...rest ] ) => {
							const person = first.role === 'user';
							const own = !! first.authorId && data.viewer === `user:${ first.authorId }`;
							const peer = person && identifyPeople && ! own;
							const bot = ! person && sharedTranscript;
							const member = membersByKey.get(
								person ? `user:${ first.authorId }` : `agent:${ first.agent }`
							);
							const agent = person ? undefined : findAgent( first.agent );
							const name = person
								? first.author || member?.name || ( own ? __( 'You' ) : __( 'Unknown person' ) )
								: member?.name || agent?.name || first.agent || __( 'Bot' );
							return (
								<div
									key={ first.id }
									className={ conversationStyles.speakerGroup }
									data-speaker={ first.role }
								>
									{ peer || bot ? (
										<span className={ clsx( styles.name, styles.speakerName ) }>
											<MemberName
												member={ {
													type: peer ? 'person' : 'bot',
													name,
													avatar: member?.avatar || agent?.icon,
												} }
											/>
										</span>
									) : person && ! identifyPeople && first.author ? (
										<span className={ styles.author }>{ first.author }</span>
									) : null }
									{ [ first, ...rest ].map( ( { id, role, text, thread } ) => {
										const threadAction = isChannel
											? { open: !! thread, run: () => void openMessageThread( id, thread ) }
											: undefined;
										return (
											<Fragment key={ id }>
												{ role === 'user' ? (
													<UserTurn
														entryId={ id }
														showActions
														authorName={ sharedTranscript ? name : undefined }
														peer={ peer }
														text={ text }
														threadAction={ threadAction }
													/>
												) : (
													<AssistantText
														entryId={ id }
														text={ text }
														messageText={ text }
														copyText={ text }
														threadAction={ threadAction }
														authorName={ sharedTranscript ? name : undefined }
														agentName={
															! bot && id === first.id ? agent?.name || first.agent : undefined
														}
													/>
												) }
												{ thread && (
													<ThreadLink siteId={ siteId } thread={ thread } leading={ peer || bot } />
												) }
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
							.map( ( { id, text } ) => (
								<div key={ id } className={ conversationStyles.speakerGroup } data-speaker="user">
									<UserTurn
										entryId={ id }
										showActions={ false }
										text={ text }
										authorName={ sharedTranscript ? __( 'You' ) : undefined }
									/>
								</div>
							) ) }
						{ sending.length ? <StartingActivity label={ __( 'Working' ) } /> : null }
					</div>
				</div>
			) : unreadable ? null : (
				<div className={ clsx( sessionStyles.column, sessionStyles.conversationSpacing ) }>
					<StartingActivity label={ __( 'Loading' ) } />
				</div>
			) }
			{ error }
		</SessionFrame>
	);
}
