import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type {
	SiteChannel,
	SiteChannelAction,
	SiteChannelThreadsPage,
	SiteConversation,
} from './types';

const id = z.string().min( 1 );
const cursor = z.number().int().nonnegative();
const channelInput = z.object( { channel: id.regex( /^[1-9]\d*$/ ) } );
const readInput = z.object( { conversation: id } );
const threadsInput = channelInput.extend( {
	offset: z.string().regex( /^\d+$/ ).transform( Number ).pipe( cursor ).optional(),
} );
const joinedInput = readInput.extend( { joined: z.enum( [ 'true', 'false' ] ) } );
const channelsOutput = z.object( {
	channels: z.array(
		z.object( {
			id: z.number().int().positive(),
			name: z.string(),
			connector: z.string(),
			main_session_id: id.nullable().optional(),
		} )
	),
	next_cursor: cursor.nullable(),
} );
const session = z.object( {
	session_id: id,
	title: z.string(),
	last_activity_at: z.string().nullish(),
} );
const threadsOutput = z.object( {
	sessions: z.array(
		session.extend( {
			message_count: cursor.nullish(),
			is_following: z.boolean().optional(),
			is_main: z.boolean().optional(),
		} )
	),
} );
const joinedOutput = z.object( { is_following: z.boolean() } );
const mainOutput = z.object( { session: z.object( { session_id: id } ) } );
const sessionOutput = z.object( {
	session: session.extend( {
		is_main: z.boolean().optional(),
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
	content: z.string(),
	metadata: z
		.object( {
			author_display_name: z.string().optional(),
			agent_slug: z.string().optional(),
		} )
		.optional()
		.catch( undefined ),
	thread: session.extend( { message_count: z.number().int().nonnegative() } ).optional(),
} );

const actions: readonly string[] = [
	'listChannels',
	'openChannel',
	'readChannelConversation',
	'listChannelThreads',
	'setThreadJoined',
] satisfies SiteChannelAction[];

export function isSiteChannelAction( name: string ): name is SiteChannelAction {
	return actions.includes( name );
}

function fail( output?: unknown ): never {
	const code = siteAbilityError( output );
	let message: string;
	switch ( code ) {
		case 'ability_invalid_permissions':
		case 'agents_conversation_session_forbidden':
		case 'agents_conversation_session_owner_forbidden':
		case 'agents_conversation_session_user_owner_forbidden':
			message = __( 'Your WordPress account can’t do this on the site.' );
			break;
		case 'agents_thread_following_user_required':
			message = __( 'Sign in to the site to join or leave a thread.' );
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

function activity( value: string | null | undefined ) {
	// The table store returns WordPress GMT timestamps without an offset.
	return value?.replace( /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/, '$1T$2Z' ) || undefined;
}

function summary( row: z.infer< typeof session > ) {
	return {
		id: row.session_id,
		title: row.title.trim() || undefined,
		updatedAt: activity( row.last_activity_at ),
	};
}

const owner = ( key: string ) => ( { type: 'channel', key } );
const limit = 100;

async function listChannels( run: RunAbility ): Promise< SiteChannel[] | null > {
	const channels = new Map< string, Omit< SiteChannel, 'threads' > >();
	let offset = 0;
	while ( true ) {
		const output = await run( 'agents/list-channels', { cursor: offset, limit } );
		if (
			offset === 0 &&
			[
				'outdated_agents_api',
				'rest_ability_not_found',
				'rest_no_route',
				'agents_channel_store_unavailable',
			].includes( siteAbilityError( output ) ?? '' )
		)
			return null;
		const page = parse( channelsOutput, output );
		for ( const row of page.channels ) {
			if ( row.connector !== '' ) continue;
			// Older versions can list channels but do not support opening their main chat.
			if ( row.main_session_id === undefined ) return null;
			const id = String( row.id );
			channels.set( id, { id, name: row.name, mainConversationId: row.main_session_id } );
		}
		if ( page.next_cursor === null ) break;
		if ( page.next_cursor <= offset ) fail();
		offset = page.next_cursor;
	}
	return Promise.all(
		[ ...channels.values() ].map( async ( channel ) => {
			const threads = new Map< string, ReturnType< typeof summary > >();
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
				for ( const row of sessions ) threads.set( row.session_id, summary( row ) );
				if ( sessions.length < limit ) break;
				if ( threads.size === previousSize ) fail();
			}
			return { ...channel, threads: [ ...threads.values() ] };
		} )
	);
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
				...summary( row ),
				messageCount: row.message_count ?? undefined,
				joined: row.is_following === true,
			} ) ),
		nextOffset: sessions.length === pageSize ? offset + pageSize : null,
	};
}

async function readConversation(
	conversation: string,
	run: RunAbility
): Promise< SiteConversation > {
	const read = async ( cursor?: number ) =>
		parse(
			sessionOutput,
			await run( 'agents/get-conversation-session', {
				session_id: conversation,
				limit,
				...( cursor === undefined ? {} : { cursor } ),
			} )
		).session;
	const first = await read();
	const start = Math.max( 0, first.message_count - limit );
	const page = start && first.next_cursor !== null ? await read( start ) : first;
	if ( page.session_id !== conversation || page.owner_type !== 'channel' ) fail();
	return {
		...summary( page ),
		channelId: page.owner_key,
		isMain: page.is_main,
		messages: page.messages.flatMap( ( value ) => {
			const parsed = message.safeParse( value );
			if ( ! parsed.success ) return [];
			const { id, role, content, metadata, thread } = parsed.data;
			if ( ! content.trim() && ! thread ) return [];
			return [
				{
					id,
					role,
					text: content,
					author: metadata?.author_display_name,
					agent: metadata?.agent_slug || page.agent_slug || undefined,
					thread: thread && { ...summary( thread ), messageCount: thread.message_count },
				},
			];
		} ),
	};
}

export async function runSiteChannelAction(
	action: SiteChannelAction,
	input: Record< string, string >,
	run: RunAbility
) {
	switch ( action ) {
		case 'listChannels':
			return listChannels( run );
		case 'openChannel': {
			const { channel } = channelInput.parse( input );
			const { session } = parse(
				mainOutput,
				await run( 'agents/create-conversation-session', {
					session_owner: owner( channel ),
					main: true,
				} )
			);
			return { id: session.session_id };
		}
		case 'readChannelConversation':
			return readConversation( readInput.parse( input ).conversation, run );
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
