import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';
import { createA2AConnection, getConversation, listConversations } from '@studio/providers/a2a';
import { RemoteSiteError } from '@studio/providers/errors';
import { runSiteChannelAction } from '@studio/providers/site-channels';
import { runAgentRestAbility } from '@studio/providers/site-file-upload';
import { listConversationAgents, runConversationAction } from '@studio/providers/wpcom/sites/agent';
import { z } from 'zod';
import type { EndpointOptions } from '@studio/providers/a2a/request';
import type {
	SiteChannelAction,
	SiteChannels,
	SiteConversation,
	SiteConversationSummary,
	SiteQuestionAnswer,
	SiteThreadSummary,
} from '@studio/providers/types';
import { getCard, streamingFetch, type SelfHostedSite } from './agent-card';
import { basicAuth } from './auth';
import { getCredentials } from './storage';
import { SignInAgainError, wpcomAuthorization, wpcomToken } from './wpcom-account';
import { wpcomSiteAgentEndpoint, type WpcomSite } from './wpcom-sites';

export type Site = WpcomSite | SelfHostedSite;

export const siteKey = ( site: Site ) =>
	'provider' in site ? `wpcom:${ site.id }` : `site:${ site.origin }`;

async function endpointOf( site: Site, signal?: AbortSignal ): Promise< EndpointOptions > {
	if ( 'provider' in site ) {
		return {
			endpoint: wpcomSiteAgentEndpoint( site.id ),
			headers: { Authorization: await wpcomAuthorization( site.accountId ) },
			fetch: streamingFetch,
			redirect: 'error',
		};
	}
	const [ card, credentials ] = await Promise.all( [
		getCard( site, signal ),
		getCredentials( site.origin ),
	] );
	return {
		endpoint: card.url,
		headers: { Authorization: basicAuth( credentials ) },
		fetch: streamingFetch,
		redirect: 'error',
		streaming: card.streaming,
	};
}

// Runs one of the actions Studio's own channels use, on the site itself.
async function channelAction(
	site: Site,
	action: SiteChannelAction,
	input: Record< string, string > = {}
) {
	if ( ! ( 'provider' in site ) ) {
		const endpoint = await endpointOf( site );
		return runSiteChannelAction( action, input, ( ability, values ) =>
			runAgentRestAbility( endpoint, ability, values )
		);
	}
	const token = await wpcomToken( site.accountId );
	return runConversationAction( { token, blogId: site.id }, action, input ).catch( ( error ) => {
		throw error instanceof Error && error.message === 'HTTP 401' ? new SignInAgainError() : error;
	} );
}

const accessibleAgents = z.object( {
	agents: z.array( z.object( { slug: z.string(), label: z.string() } ) ),
} );

/** The names of the site's bots, by the id their messages carry. */
export async function botNames( site: Site ): Promise< Record< string, string > > {
	if ( 'provider' in site ) {
		const agents = await listConversationAgents( {
			token: await wpcomToken( site.accountId ),
			blogId: site.id,
		} );
		return Object.fromEntries( ( agents ?? [] ).map( ( { id, name } ) => [ id, name ] ) );
	}
	const [ card, endpoint ] = await Promise.all( [ getCard( site ), endpointOf( site ) ] );
	const listed = accessibleAgents.safeParse(
		await runAgentRestAbility( endpoint, 'agents/list-accessible-agents', {} )
	);
	const main = new URL( card.url ).pathname.split( '/' ).filter( Boolean ).at( -1 )!;
	return {
		...Object.fromEntries(
			( listed.data?.agents ?? [] ).map( ( { slug, label } ) => [ slug, label ] )
		),
		[ main ]: card.name,
	};
}

// Null when the site has no channels: an older Agents API, or none.
export const listChannels = ( site: Site ) =>
	channelAction( site, 'listChannels' ) as Promise< SiteChannels | null >;

// The person's own chats with the site's agent. Those in channels are listed there.
export async function listChats( site: Site ): Promise< SiteConversationSummary[] > {
	const chats = await listConversations( await endpointOf( site ) );
	return chats.filter( ( { channelId } ) => ! channelId );
}

/** A conversation to open: in a channel, or the person's own chat with the site's agent. */
export type Place = { kind: 'channel' | 'chat'; id: string };

export async function readConversation(
	site: Site,
	{ kind, id }: Place,
	before?: number
): Promise< SiteConversation > {
	if ( kind === 'chat' ) return getConversation( await endpointOf( site ), id );
	const conversation = await channelAction( site, 'readChannelConversation', {
		conversation: id,
		...( before !== undefined && { before: String( before ) } ),
	} );
	if ( ! conversation ) {
		throw new RemoteSiteError( 'You can no longer read this conversation.', 'site_channel' );
	}
	return conversation as SiteConversation;
}

/** Sends a message. In a channel it resolves once the site has it, and in a chat once it's answered. */
export async function sendMessage(
	site: Site,
	{ kind, id }: Place,
	text: string,
	answer?: SiteQuestionAnswer
) {
	// Only the agent that asked can take an answer, wherever it asked.
	if ( kind === 'channel' && ! answer ) {
		await channelAction( site, 'postChannelMessage', { conversation: id, text, mentions: '[]' } );
		return;
	}
	const agent = createA2AConnection( {
		resolve: ( signal ) => endpointOf( site, signal ),
		contextId: id,
		mentions: [],
		answer,
		client: { name: 'studio-mobile', label: 'WordPress Studio on a phone' },
	} );
	const reply = await agent.stream!(
		agent.model,
		normalizeContext( { messages: [ { role: 'user', content: text, timestamp: Date.now() } ] } )
	).result();
	if ( reply.stopReason === 'error' ) throw new Error( reply.errorMessage );
}

/** Opens the thread under a channel message, starting it when there's none. */
export const startThread = ( site: Site, conversation: string, message: string ) =>
	channelAction( site, 'startChannelThread', {
		conversation,
		message,
	} ) as Promise< SiteThreadSummary >;

/** The channel's main conversation, which the site makes the first time someone opens it. */
export async function openChannel( site: Site, channel: string ) {
	const { id } = ( await channelAction( site, 'openChannel', { channel } ) ) as { id: string };
	return id;
}
