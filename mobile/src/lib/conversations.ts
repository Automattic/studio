import { fetch } from 'expo/fetch';
import { z } from 'zod';
import { basicAuth, type Credentials } from './auth';
import { siteUrl } from './site-url';

const optionalText = z.string().nullish();
const session = z.object( {
	session_id: z.string(),
	agent_slug: z.string(),
	title: optionalText,
	scope: z.string(),
	message_count: z.number().int().nonnegative(),
	last_activity_at: z.string(),
	metadata: z
		.object( { platform: optionalText, title: optionalText, thread_id: optionalText } )
		.nullish(),
} );
const message = z.object( {
	id: z.union( [ z.string(), z.number() ] ),
	role: z.enum( [ 'user', 'assistant' ] ),
	content: z.string(),
	metadata: z.object( { author_display_name: optionalText, created_at: optionalText } ).nullish(),
} );
const sessions = z.object( { sessions: z.array( session ) } );
const page = z.object( { session: z.object( { messages: z.array( message ) } ) } );

export type Session = z.infer< typeof session >;
export type Message = z.infer< typeof message >;

type Access = { origin: string; credentials: Credentials; signal?: AbortSignal };

export class OutdatedSiteError extends Error {
	constructor() {
		super( 'This site is outdated. Update WordPress and its Agents API plugin to load chats.' );
	}
}

async function run< T >( access: Access, ability: string, input: object, schema: z.ZodType< T > ) {
	const { origin } = siteUrl( access.origin );
	const response = await fetch( `${ origin }/wp-json/wp-abilities/v1/abilities/${ ability }/run`, {
		method: 'POST',
		redirect: 'error',
		signal: access.signal,
		headers: {
			Authorization: basicAuth( access.credentials ),
			'Content-Type': 'application/json',
			Accept: 'application/json',
		},
		body: JSON.stringify( { input } ),
	} );
	if ( response.status === 404 ) throw new OutdatedSiteError();
	if ( response.status === 401 || response.status === 403 )
		throw new Error(
			'WordPress refused access. Check your application password and chat permissions.'
		);
	if ( ! response.ok ) throw new Error( `Could not load chats (HTTP ${ response.status }).` );
	const result = schema.safeParse( await response.json().catch( () => null ) );
	if ( ! result.success ) throw new Error( 'WordPress returned an unexpected chat response.' );
	return result.data;
}

export async function listSessions( access: Access ) {
	const result = await run( access, 'agents/list-conversation-sessions', { limit: 50 }, sessions );
	return result.sessions.sort( ( a, b ) => b.last_activity_at.localeCompare( a.last_activity_at ) );
}

export async function getMessages(
	access: Access,
	sessionId: string,
	cursor: number,
	limit: number
) {
	const result = await run(
		access,
		'agents/get-conversation-session',
		{ session_id: sessionId, cursor, limit },
		page
	);
	return result.session.messages;
}
