import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { normalizeChannelSiteUrl } from './channel-site-url';
import { RemoteSiteError, siteAbilityError } from './errors';
import { readSiteFiles, siteFileSchema, SITE_CHAT_MAX_FILES } from './site-conversation-files';
import { agentActivity, agentIds, waitingAgents } from './site-conversation-status';
import { siteQuestionMetadata } from './site-questions';
import { readToolStep, transcriptTime } from './site-tool-steps';
import type { RunAbility } from './site-members';
import type {
	AgentClient,
	SiteChannel,
	SiteChannelAction,
	SiteChannels,
	SiteChannelThreadsPage,
	SiteConversation,
	SiteMention,
} from './types';

const id = z.string().min( 1 );
const cursor = z.number().int().nonnegative();
const channelInput = z.object( { channel: id.regex( /^[1-9]\d*$/ ) } );
const readInput = z.object( { conversation: id } );
const conversationInput = readInput.extend( {
	before: z.string().regex( /^\d+$/ ).transform( Number ).pipe( cursor.min( 1 ) ).optional(),
} );
const threadsInput = channelInput.extend( {
	offset: z.string().regex( /^\d+$/ ).transform( Number ).pipe( cursor ).optional(),
} );
const mentionsSchema = z.array(
	z.object( {
		type: z.enum( [ 'user', 'agent' ] ),
		id: z.union( [ id, z.number().int() ] ).transform( String ),
	} )
);
const postInput = readInput.extend( {
	text: z.string().trim(),
	files: z
		.string()
		.transform( ( value ) =>
			z.array( siteFileSchema ).max( SITE_CHAT_MAX_FILES ).parse( JSON.parse( value ) )
		)
		.optional(),
	mentions: z.string().transform( ( value ) => mentionsSchema.parse( JSON.parse( value ) ) ),
} );
const joinedInput = readInput.extend( { joined: z.enum( [ 'true', 'false' ] ) } );
const visibility = z.enum( [ 'members', 'site' ] );
const replies = z.enum( [ 'per-message', 'none', 'existing-only' ] );
const name = z.string().trim().min( 1 ).max( 255 );
const siteUrl = z.string().transform( ( value, ctx ) => {
	const url = normalizeChannelSiteUrl( value );
	if ( url ) return url;
	ctx.addIssue( { code: 'custom', message: __( 'Enter a valid site address.' ) } );
	return z.NEVER;
} );
const settings = z.object( {
	name,
	site_url: z.union( [ siteUrl, z.literal( 'null' ).transform( () => null ) ] ).optional(),
	visibility: visibility.optional(),
	threads: z.union( [ replies, z.literal( 'null' ).transform( () => null ) ] ).optional(),
} );
const channelRow = z.object( {
	id: z.number().int().positive(),
	name: z.string(),
	connector: z.string(),
	kind: z.string().optional(),
	site_url: z.string().nullable().optional(),
	main_session_id: id.nullable().optional(),
	main_activity_gmt: z.string().nullable().optional(),
	parent_id: z.number().int().positive().nullable().optional(),
	visibility: visibility.optional(),
	threads: replies.nullable().optional(),
	effective_threads: replies.nullable().optional(),
	viewer_access: z
		.object( {
			member: id,
			can_update: z.boolean(),
			can_delete: z.boolean(),
			can_leave: z.boolean(),
		} )
		.nullish(),
} );
const channelOutput = z.object( { channel: channelRow } );
const channelsOutput = z.object( {
	channels: z.array( channelRow ),
	next_cursor: cursor.nullable(),
} );
const session = z.object( {
	active_agents: agentIds,
	next_agents: agentIds,
	waiting_agents: waitingAgents,
	offline_agents: agentIds,
	needs_you_agents: agentIds,
	activity: agentActivity,
	session_id: id,
	title: z.string(),
	last_activity_at: z.string().nullish(),
	viewer_access: z.object( { member: id, can_leave: z.boolean() } ).nullish(),
} );
const authorMetadata = z.object( {
	author_id: z.union( [ id, z.number().int() ] ).transform( String ).nullish().catch( undefined ),
	author_display_name: z.string().nullish(),
	agent_slug: z.string().nullish(),
} );
const threadSummary = session.extend( {
	origin_item_id: id.nullish().catch( undefined ),
	last_message: z
		.object( {
			role: z.enum( [ 'user', 'assistant' ] ),
			author: authorMetadata,
			preview: z.string(),
			created_gmt: z.string().nullish(),
			message_id: id.nullish().catch( undefined ),
		} )
		.nullish()
		.catch( undefined ),
	participants: z.array( authorMetadata ).nullish().catch( undefined ),
} );
const threadsOutput = z.object( {
	sessions: z.array(
		threadSummary.extend( {
			message_count: cursor.nullish(),
			is_following: z.boolean().optional(),
			is_main: z.boolean().optional(),
		} )
	),
} );
const addedOutput = z.object( {
	sessions: z.array( session.extend( { owner_type: z.string(), owner_key: id } ) ),
} );
const gmt = z.string().regex( /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/ );
const mentionsInput = z.object( {
	after_gmt: gmt.optional(),
	limit: z
		.string()
		.regex( /^\d+$/ )
		.transform( Number )
		.pipe( z.number().int().min( 1 ).max( 100 ) )
		.optional(),
} );
const mentionsOutput = z.object( {
	mentions: z.array(
		z.object( {
			session_id: id,
			session_title: z.string(),
			channel: z.object( { id, name: z.string().nullable() } ).nullable(),
			message_id: id,
			author: z.object( {
				author_id: z.union( [ id, z.number().int() ] ).transform( String ).optional(),
				author_display_name: z.string().optional(),
				author_is_bot: z.boolean().optional(),
				agent_slug: z.string().optional(),
			} ),
			preview: z.string(),
			created_gmt: gmt,
		} )
	),
} );
const joinedOutput = z.object( { is_following: z.boolean() } );
const mainOutput = z.object( { session: z.object( { session_id: id } ) } );
const sessionOutput = z.object( {
	session: session.extend( {
		is_main: z.boolean().optional(),
		viewer: z.string().nullable().optional(),
		parent_session_id: id.nullish(),
		origin_item_id: id.nullish(),
		owner_type: z.string(),
		owner_key: z.string(),
		agent_slug: z.string(),
		message_count: z.number().int().nonnegative(),
		next_cursor: cursor.nullable(),
		messages: z.array( z.unknown() ),
	} ),
} );
const message = z.object( {
	id,
	role: z.enum( [ 'user', 'assistant' ] ),
	content: z.string().nullish(),
	created_at: z.string().nullish().catch( undefined ),
	attachments: z.array( z.unknown() ).optional().catch( undefined ),
	metadata: z
		.object( {
			author_id: z
				.union( [ id, z.number().int() ] )
				.transform( String )
				.optional()
				.catch( undefined ),
			mentions: mentionsSchema.optional().catch( undefined ),
			author_display_name: z.string().nullish().catch( undefined ),
			agent_slug: z.string().nullish().catch( undefined ),
			_agents_chat_run_id: z.string().min( 1 ).optional().catch( undefined ),
			origin: z
				.object( { session_id: id, run_id: z.string().min( 1 ).optional().catch( undefined ) } )
				.optional()
				.catch( undefined ),
			...siteQuestionMetadata,
		} )
		.optional()
		.catch( undefined ),
	thread: threadSummary.extend( { message_count: cursor } ).optional(),
} );

// What a bot sent to another conversation, noted in the one it sent it from.
const sentRecord = z.object( {
	id,
	role: z.literal( 'system' ),
	metadata: z.object( {
		sent: z.object( { session_id: id, message_id: id, run_id: id, agent: id } ),
	} ),
} );

const actions: readonly string[] = [
	'listChannels',
	'listMentions',
	'openChannel',
	'createChannel',
	'updateChannel',
	'deleteChannel',
	'newChannelThread',
	'startChannelThread',
	'renameThread',
	'postChannelMessage',
	'readChannelConversation',
	'listChannelThreads',
	'setThreadJoined',
] satisfies SiteChannelAction[];

export function isSiteChannelAction( name: string ): name is SiteChannelAction {
	return actions.includes( name );
}

// Whether the site answered that the person may not do this.
function isRefused( output: unknown ) {
	return [
		'permission_denied',
		'rest_ability_cannot_execute',
		'ability_invalid_permissions',
		'agents_conversation_session_forbidden',
		'agents_conversation_session_owner_forbidden',
		'agents_conversation_session_user_owner_forbidden',
	].includes( siteAbilityError( output ) ?? '' );
}

function fail( output?: unknown ): never {
	if ( isRefused( output ) ) {
		throw new RemoteSiteError(
			__( 'Your WordPress account can’t do this on the site.' ),
			'site_channels'
		);
	}
	const code = siteAbilityError( output );
	let message: string;
	switch ( code ) {
		case 'outdated_agents_api':
		case 'rest_ability_not_found':
		case 'rest_no_route':
			message = __( 'Update the site’s Agents API to change channels or start threads.' );
			break;
		case 'wordpress_user':
			message = __( 'Enter an existing WordPress user in the site’s connection settings.' );
			break;
		case 'agents_thread_following_user_required':
			message = __( 'Sign in to the site to join or leave a thread.' );
			break;
		case 'agents_channel_has_children':
			message = __( 'Delete the sub-channels first.' );
			break;
		case 'agents_channel_bridged':
			message = __( 'Delete this channel on the platform it belongs to.' );
			break;
		case 'agents_channel_invalid_name':
			message = __( 'A channel needs a name.' );
			break;
		case 'agents_channel_thread_requires_main':
		case 'agents_channel_thread_invalid_input':
		case 'agents_channel_thread_message_not_found':
			message = __( 'This message can’t start a thread.' );
			break;
		case 'agents_thread_following_requires_thread':
			message = __( 'This thread is no longer available.' );
			break;
		default:
			message = __( 'The site didn’t complete the channel request.' );
	}
	throw new RemoteSiteError( message, 'site_channels' );
}

function parse< T >( schema: z.ZodType< T >, output: unknown ): T {
	const result = schema.safeParse( output );
	return result.success ? result.data : fail( output );
}

const activity = transcriptTime;

function botStatus( row: z.infer< typeof session > ) {
	return {
		...( row.active_agents !== undefined && { activeAgents: row.active_agents } ),
		...( row.next_agents !== undefined && { nextAgents: row.next_agents } ),
		...( row.waiting_agents !== undefined && { waitingAgents: row.waiting_agents } ),
		...( row.activity !== undefined && { activity: row.activity } ),
		...( row.offline_agents !== undefined && { offlineAgents: row.offline_agents } ),
		...( row.needs_you_agents !== undefined && { needsYouAgents: row.needs_you_agents } ),
	};
}

export async function readBotChatStatus( input: Record< string, string >, run: RunAbility ) {
	// `steps` reads the latest messages too. `known` is how many there were last time.
	const { conversation, agent, steps, known } = readInput
		.extend( {
			agent: id,
			steps: z.literal( 'true' ).optional(),
			known: z.coerce.number().int().min( 0 ).catch( 0 ),
		} )
		.parse( input );
	const schema = z.object( {
		session: session.extend( {
			messages: z.array( z.unknown() ).optional(),
			message_count: cursor.optional(),
			next_cursor: cursor.nullish(),
		} ),
	} );
	const read = async ( cursor?: number ) =>
		schema.safeParse(
			await run( 'agents/get-conversation-session', {
				session_id: conversation,
				agent,
				limit: steps ? limit : 1,
				...( cursor && { cursor } ),
			} )
		).data?.session;
	// Each read can start WP-CLI, so leave room for new messages instead of reading twice.
	const first = await read( steps && Math.max( 0, known - limit / 2 ) );
	const start =
		steps && first?.next_cursor ? Math.max( 0, ( first.message_count ?? 0 ) - limit ) : 0;
	const row = start ? await read( start ) : first;
	if ( ! row || row.session_id !== conversation ) return null;
	const canChatAgents = await Promise.all(
		( row.waiting_agents ?? [] ).map( async ( { agent } ) =>
			z
				.object( { can_chat: z.literal( true ) } )
				.safeParse( await run( 'agents/can-access-agent', { agent } ).catch( () => null ) ).success
				? agent
				: undefined
		)
	);
	return {
		...botStatus( row ),
		messageCount: row.message_count,
		messages: ! steps
			? undefined
			: row.messages?.flatMap( ( value ): SiteConversation[ 'messages' ] => {
					const step = readToolStep( value, { agent } );
					if ( step ) return [ step ];
					const reply = message.safeParse( value ).data;
					return reply
						? [
								{
									id: reply.id,
									role: reply.role,
									text: reply.content ?? '',
									agent: reply.metadata?.agent_slug || agent,
									runId: reply.metadata?._agents_chat_run_id,
									createdAt: transcriptTime( reply.created_at ),
								},
						  ]
						: [];
			  } ),
		canChatAgents: canChatAgents.filter( ( id ) => id !== undefined ),
	};
}

function summary( row: z.infer< typeof session > ) {
	return {
		...botStatus( row ),
		id: row.session_id,
		title: row.title.trim() || undefined,
		updatedAt: activity( row.last_activity_at ),
		...( row.viewer_access && {
			access: row.viewer_access.can_leave ? { viewer: row.viewer_access.member } : {},
		} ),
	};
}

function threadDetails( row: z.infer< typeof threadSummary > ) {
	const last = row.last_message;
	const details = summary( row );
	// Older sites don't say whether a bot is still writing, so their replies are left out.
	const finished =
		last?.role === 'assistant' &&
		last.message_id &&
		last.preview.trim() &&
		details.updatedAt &&
		row.active_agents?.length === 0 &&
		row.next_agents?.length === 0;
	return {
		...details,
		...( finished && {
			finishedReply: {
				messageId: last.message_id!,
				createdAt: activity( last.created_gmt ) ?? details.updatedAt!,
				preview: last.preview,
				author: last.author.author_display_name ?? undefined,
				agentId: last.author.agent_slug ?? undefined,
			},
		} ),
		...( row.origin_item_id && { originMessageId: row.origin_item_id } ),
		...( last !== undefined && {
			lastMessage: last && {
				role: last.role,
				author: last.author.author_display_name ?? undefined,
				authorId: last.author.author_id ?? undefined,
				agent: last.author.agent_slug ?? undefined,
				preview: last.preview,
				createdAt: activity( last.created_gmt ),
			},
		} ),
		...( row.participants && {
			participants: row.participants.flatMap(
				( { author_id, agent_slug, author_display_name } ) => {
					const id = agent_slug || author_id;
					return id
						? {
								id,
								type: agent_slug ? ( 'bot' as const ) : ( 'person' as const ),
								name: author_display_name ?? undefined,
						  }
						: [];
				}
			),
		} ),
	};
}

const owner = ( key: string ) => ( { type: 'channel', key } );
const limit = 100;

function channelSummary( row: z.infer< typeof channelRow > ): Omit< SiteChannel, 'threads' > {
	return {
		id: String( row.id ),
		name: row.name,
		...( row.kind === 'direct' && { direct: true } ),
		...( row.viewer_access && {
			access: {
				canUpdate: row.viewer_access.can_update,
				canDelete: row.viewer_access.can_delete,
				...( row.viewer_access.can_leave && { viewer: row.viewer_access.member } ),
			},
		} ),
		mainConversationId: row.main_session_id ?? null,
		...( row.main_activity_gmt !== undefined && {
			mainActivityAt: activity( row.main_activity_gmt ) ?? null,
		} ),
		...( row.site_url !== undefined && { siteUrl: row.site_url } ),
		...( row.visibility !== undefined && { visibility: row.visibility } ),
		...( row.threads !== undefined && { botReplies: row.threads } ),
		...( row.effective_threads !== undefined && { effectiveBotReplies: row.effective_threads } ),
		...( row.parent_id !== undefined && {
			parentId: row.parent_id === null ? null : String( row.parent_id ),
		} ),
	};
}

async function listAddedThreads( run: RunAbility, readable: ReadonlyMap< string, unknown > ) {
	const threads = new Map< string, SiteChannels[ 'addedThreads' ][ number ] >();
	const seen = new Set< string >();
	for ( let offset = 0; ; offset += limit ) {
		const { sessions } = parse(
			addedOutput,
			await run( 'agents/list-conversation-sessions', { added_only: true, limit, offset } )
		);
		const previousSize = seen.size;
		for ( const row of sessions ) {
			seen.add( row.session_id );
			// Older sites ignore added_only and return the user's own private chats.
			if ( row.owner_type === 'channel' && ! readable.has( row.owner_key ) ) {
				threads.set( row.session_id, { ...summary( row ), channelId: row.owner_key } );
			}
		}
		if ( sessions.length < limit ) return [ ...threads.values() ];
		if ( seen.size === previousSize ) fail();
	}
}

async function listChannels( run: RunAbility ): Promise< SiteChannels | null > {
	const channels = new Map< string, Omit< SiteChannel, 'threads' > >();
	let offset = 0;
	while ( true ) {
		const output = await run( 'agents/list-channels', { cursor: offset, limit } );
		if (
			offset === 0 &&
			( isRefused( output ) ||
				[
					'outdated_agents_api',
					'rest_ability_not_found',
					'rest_no_route',
					'agents_channel_store_unavailable',
				].includes( siteAbilityError( output ) ?? '' ) )
		)
			return null;
		const page = parse( channelsOutput, output );
		for ( const row of page.channels ) {
			if ( row.connector !== '' ) continue;
			// Older versions can list channels but do not support opening their main chat.
			if ( row.main_session_id === undefined ) return null;
			channels.set( String( row.id ), channelSummary( row ) );
		}
		if ( page.next_cursor === null ) break;
		if ( page.next_cursor <= offset ) fail();
		offset = page.next_cursor;
	}
	const listed = await Promise.all(
		[ ...channels.values() ].map( async ( channel ) => {
			const threads = new Map< string, z.infer< typeof threadsOutput >[ 'sessions' ][ number ] >();
			for ( let offset = 0; ; offset += limit ) {
				const { sessions } = parse(
					threadsOutput,
					await run( 'agents/list-conversation-sessions', {
						session_owner: owner( channel.id ),
						followed_only: true,
						limit,
						...( offset > 0 && { offset } ),
					} )
				);
				const previousSize = threads.size;
				for ( const row of sessions ) threads.set( row.session_id, row );
				if ( sessions.length < limit ) break;
				if ( threads.size === previousSize ) fail();
			}
			return {
				...channel,
				threads: [ ...threads.values() ]
					.filter(
						( row ) =>
							! row.is_main &&
							row.is_following !== false &&
							row.session_id !== channel.mainConversationId
					)
					.map( threadDetails ),
			};
		} )
	);
	const addedThreads = await listAddedThreads( run, channels ).catch( () => [] );
	return { channels: listed, addedThreads };
}

async function listMentions(
	input: Record< string, string >,
	run: RunAbility
): Promise< SiteMention[] | null > {
	const output = await run( 'agents/list-mentions', mentionsInput.parse( input ) );
	if (
		[ 'outdated_agents_api', 'rest_ability_not_found', 'rest_no_route' ].includes(
			siteAbilityError( output ) ?? ''
		)
	) {
		return null;
	}
	return parse( mentionsOutput, output ).mentions.map( ( row ) => ( {
		conversationId: row.session_id,
		conversationTitle: row.session_title,
		channel: row.channel && { id: row.channel.id, name: row.channel.name ?? '' },
		messageId: row.message_id,
		author: {
			id: row.author.author_id,
			displayName: row.author.author_display_name,
			isBot: row.author.author_is_bot,
			agentSlug: row.author.agent_slug,
		},
		preview: row.preview,
		createdAt: activity( row.created_gmt )!,
	} ) );
}

async function listChannelThreads(
	channel: string,
	offset: number,
	run: RunAbility
): Promise< SiteChannelThreadsPage > {
	const pageSize = 30;
	const { sessions } = parse(
		threadsOutput,
		await run( 'agents/list-conversation-sessions', {
			session_owner: owner( channel ),
			limit: pageSize,
			offset,
		} )
	);
	return {
		threads: sessions
			.filter( ( row ) => ! row.is_main )
			.map( ( row ) => ( {
				...threadDetails( row ),
				messageCount: row.message_count ?? undefined,
				joined: row.is_following === true,
			} ) ),
		nextOffset: sessions.length === pageSize ? offset + pageSize : null,
	};
}

// The latest messages, or the ones just before the first `before`.
// Null when the site doesn't let the person read the conversation.
async function readConversation(
	conversation: string,
	before: number | undefined,
	run: RunAbility
): Promise< SiteConversation | null > {
	const request = ( cursor?: number, count = limit ) =>
		run( 'agents/get-conversation-session', {
			session_id: conversation,
			limit: count,
			...( cursor === undefined ? {} : { cursor } ),
		} );
	const read = async ( cursor: number, count?: number ) =>
		parse( sessionOutput, await request( cursor, count ) ).session;
	const parseMessages = ( page: Awaited< ReturnType< typeof read > > ) => {
		const messages: SiteConversation[ 'messages' ] = page.messages.flatMap( ( value ) => {
			const step = readToolStep( value, { agent: page.agent_slug || undefined } );
			if ( step ) return [ step ];
			const parsed = message.safeParse( value );
			if ( ! parsed.success ) return [];
			const { id, role, content, metadata, thread, attachments } = parsed.data;
			const files = readSiteFiles( attachments ?? [] );
			const question = role === 'assistant' ? metadata?.input_required : undefined;
			// Session reads preserve the asking run ID; legacy A2A history only has the session ID.
			const taskId = metadata?._agents_chat_run_id;
			const answerTo = role === 'user' ? metadata?.answer_to : undefined;
			if (
				! content?.trim() &&
				! files &&
				! thread &&
				! question &&
				! answerTo &&
				id !== page.origin_item_id
			)
				return [];
			return [
				{
					id,
					role,
					text: content ?? '',
					...( files && { files } ),
					...( question && { question: { ...question, ...( taskId && { taskId } ) } } ),
					...( answerTo && { answerTo } ),
					author: metadata?.author_display_name ?? undefined,
					authorId: metadata?.author_id,
					...( metadata?.mentions && { mentions: metadata.mentions } ),
					agent: metadata?.agent_slug || page.agent_slug || undefined,
					...( taskId && { runId: taskId } ),
					...( parsed.data.created_at && { createdAt: transcriptTime( parsed.data.created_at ) } ),
					sentFrom: metadata?.origin && {
						conversationId: metadata.origin.session_id,
						...( metadata.origin.run_id && { runId: metadata.origin.run_id } ),
					},
					thread: thread && { ...threadDetails( thread ), messageCount: thread.message_count },
				},
			];
		} );
		const order = page.messages.map( ( value ) => z.object( { id } ).safeParse( value ).data?.id );
		page.messages.forEach( ( value, index ) => {
			const record = sentRecord.safeParse( value ).data;
			if ( ! record ) return;
			const { session_id, message_id, run_id, agent } = record.metadata.sent;
			const before = new Set( order.slice( 0, index ) );
			const visible = messages.filter( ( row ) => ! row.step );
			const row =
				visible.filter( ( { runId } ) => runId === run_id ).at( -1 ) ??
				visible.filter( ( message ) => before.has( message.id ) ).at( -1 );
			if ( ! row ) return;
			( row.sentTo ??= [] ).push( {
				id: record.id,
				conversationId: session_id,
				messageId: message_id,
				runId: run_id,
				agent,
			} );
		} );
		return messages;
	};
	let start: number;
	let page: Awaited< ReturnType< typeof read > >;
	let originMessage: SiteConversation[ 'messages' ][ number ] | undefined;
	if ( before === undefined ) {
		const latest = await request();
		if ( isRefused( latest ) ) return null;
		page = parse( sessionOutput, latest ).session;
		start = page.next_cursor === null ? 0 : Math.max( 0, page.message_count - limit );
		if ( page.parent_session_id && page.origin_item_id ) {
			originMessage = parseMessages( page ).find( ( row ) => row.id === page.origin_item_id );
		}
		if ( start ) page = await read( start );
	} else {
		start = Math.max( 0, before - limit );
		page = await read( start, before - start );
	}
	if ( page.session_id !== conversation || page.owner_type !== 'channel' ) fail();
	return {
		...summary( page ),
		channelId: page.owner_key,
		isMain: page.is_main,
		viewer: page.viewer,
		...( start && { earlier: start } ),
		...( originMessage &&
			page.parent_session_id && {
				origin: {
					conversationId: page.parent_session_id,
					message: originMessage,
					replyCount: Math.max( 0, page.message_count - 1 ),
				},
			} ),
		messages: parseMessages( page ),
	};
}

export async function runSiteChannelAction(
	action: SiteChannelAction,
	input: Record< string, string >,
	run: RunAbility,
	client?: AgentClient
) {
	switch ( action ) {
		case 'listChannels':
			return listChannels( run );
		case 'listMentions':
			return listMentions( input, run );
		case 'newChannelThread':
		case 'openChannel': {
			const { channel } = channelInput.parse( input );
			const { session } = parse(
				mainOutput,
				await run( 'agents/create-conversation-session', {
					session_owner: owner( channel ),
					...( action === 'openChannel' && { main: true } ),
				} )
			);
			return { id: session.session_id };
		}
		case 'createChannel': {
			const { channel } = parse(
				channelOutput,
				await run( 'agents/create-channel', settings.parse( input ) )
			);
			return channelSummary( channel );
		}
		case 'updateChannel': {
			const { channel: id, ...changes } = settings
				.partial()
				.extend( channelInput.shape )
				.parse( input );
			const { channel } = parse(
				channelOutput,
				await run( 'agents/update-channel', { id: Number( id ), ...changes } )
			);
			return channelSummary( channel );
		}
		case 'deleteChannel': {
			const { channel } = channelInput.parse( input );
			const id = z.number().int().parse( Number( channel ) );
			const output = await run( 'agents/delete-channel', { id } ).catch( () => fail() );
			return parse( z.object( { deleted: z.literal( true ) } ), output );
		}
		case 'startChannelThread': {
			const { conversation, message } = readInput.extend( { message: id } ).parse( input );
			const { session: thread } = parse(
				z.object( { session: threadSummary.extend( { message_count: cursor } ) } ),
				await run( 'agents/create-conversation-session', {
					parent_session_id: conversation,
					origin_item_id: message,
				} )
			);
			return { ...threadDetails( thread ), messageCount: thread.message_count };
		}
		case 'renameThread': {
			const { conversation, title } = readInput
				.extend( { title: z.string().trim().min( 1 ) } )
				.parse( input );
			const { session: thread } = parse(
				z.object( { session: threadSummary } ),
				await run( 'agents/update-conversation-session-title', { session_id: conversation, title } )
			);
			return threadDetails( thread );
		}
		case 'postChannelMessage': {
			const { conversation, text, mentions, files } = postInput
				.refine( ( { text, files } ) => !! ( text || files?.length ) )
				.parse( input );
			// Naming no bot leaves it to the site: membership lets the person post, and bots they can't
			// talk to stay quiet.
			const posted = parse(
				z.object( {
					session_id: id,
					queued: z.boolean().optional(),
					responders: z
						.array( z.object( { agent_slug: id } ) )
						.optional()
						.catch( undefined ),
				} ),
				await run( 'agents/chat', {
					session_id: conversation,
					message: text,
					mentions,
					...( client && {
						client_context: { client_name: client.name, client_label: client.label },
					} ),
					...( files?.length && {
						attachments: files.map( ( { url, filename, mediaType } ) => ( {
							uri: url,
							name: filename,
							mimeType: mediaType,
						} ) ),
					} ),
				} )
			);
			return ! posted.queued && posted.responders
				? { responders: posted.responders.map( ( row ) => row.agent_slug ) }
				: true;
		}
		case 'readChannelConversation': {
			const { conversation, before } = conversationInput.parse( input );
			return readConversation( conversation, before, run );
		}
		case 'listChannelThreads': {
			const { channel, offset = 0 } = threadsInput.parse( input );
			return listChannelThreads( channel, offset, run );
		}
		case 'setThreadJoined': {
			const { conversation, joined } = joinedInput.parse( input );
			const result = parse(
				joinedOutput,
				await run( 'agents/set-thread-following', {
					session_id: conversation,
					following: joined === 'true',
				} )
			);
			return { joined: result.is_following };
		}
	}
}
