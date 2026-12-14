import { fetch } from 'expo/fetch';
import { z } from 'zod';
import type { SelfHostedSite } from './agent-card';
import { basicAuth } from './auth';
import { siteUrl } from './site-url';
import { getCredentials } from './storage';
import { throwOnWpcomAuthError, wpcomAuthorization } from './wpcom-account';
import { wpcomSiteAgentEndpoint, type WpcomSite } from './wpcom-sites';

const optionalText = z.string().nullish();
const session = z.object( {
	session_id: z.string(),
	agent_slug: z.string(),
	title: optionalText,
	scope: z.string(),
	message_count: z.number().int().nonnegative(),
	last_activity_at: z.string(),
	metadata: z
		.object( {
			platform: optionalText,
			title: optionalText,
			thread_id: optionalText,
			runtime_conversation: optionalText,
		} )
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

export type Site = WpcomSite | SelfHostedSite;

type Access = { baseUrl: string; authorization: string; wpcom: boolean; signal?: AbortSignal };

export async function conversationAccess( site: Site, signal?: AbortSignal ): Promise< Access > {
	if ( 'provider' in site ) {
		return {
			baseUrl: `${ wpcomSiteAgentEndpoint( site.id ) }/conversations`,
			authorization: await wpcomAuthorization( site.accountId ),
			wpcom: true,
			signal,
		};
	}
	const { origin } = siteUrl( site.origin );
	return {
		baseUrl: `${ origin }/wp-json/wp-abilities/v1/abilities`,
		authorization: basicAuth( await getCredentials( site.origin ) ),
		wpcom: false,
		signal,
	};
}

export class OutdatedSiteError extends Error {
	constructor() {
		super( 'This site is outdated. Update WordPress and its Agents API plugin to load chats.' );
	}
}

async function run< T >(
	access: Access,
	wpcomPath: string,
	ability: string,
	input: object,
	schema: z.ZodType< T >
) {
	const { wpcom, baseUrl, authorization, signal } = access;
	const response = await fetch(
		wpcom ? `${ baseUrl }${ wpcomPath }` : `${ baseUrl }/${ ability }/run`,
		{
			method: wpcom ? 'GET' : 'POST',
			redirect: 'error',
			signal,
			headers: {
				Authorization: authorization,
				Accept: 'application/json',
				...( wpcom ? {} : { 'Content-Type': 'application/json' } ),
			},
			body: wpcom ? undefined : JSON.stringify( { input } ),
		}
	);
	if ( response.status === ( wpcom ? 501 : 404 ) ) throw new OutdatedSiteError();
	if ( wpcom && response.status === 403 ) {
		throw new Error( 'This site’s agent does not answer your WordPress.com account.' );
	}
	if ( ! wpcom && ( response.status === 401 || response.status === 403 ) ) {
		throw new Error(
			'WordPress refused access. Check your application password and chat permissions.'
		);
	}
	const data: unknown = await response.json().catch( () => null );
	if ( wpcom ) throwOnWpcomAuthError( response.status, data );
	if ( ! response.ok ) throw new Error( `Could not load chats (HTTP ${ response.status }).` );
	const result = schema.safeParse( data );
	if ( ! result.success ) throw new Error( 'WordPress returned an unexpected chat response.' );
	return result.data;
}

export async function listSessions( access: Access ) {
	const limit = 50;
	const result = await run(
		access,
		`?limit=${ limit }`,
		'agents/list-conversation-sessions',
		{ limit },
		sessions
	);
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
		`/${ encodeURIComponent( sessionId ) }?cursor=${ cursor }&limit=${ limit }`,
		'agents/get-conversation-session',
		{ session_id: sessionId, cursor, limit },
		page
	);
	return result.session.messages;
}
