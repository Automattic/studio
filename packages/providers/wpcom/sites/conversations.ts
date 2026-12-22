import { getA2AConversation, listA2AConversations } from '../../a2a';
import {
	abilityMethod,
	listMembers,
	memberAbilityPath,
	updateMember,
	type MemberRequest,
} from '../../a2a/members';
import { sendA2AConversationMessage } from '../../a2a/routed-chat';
import {
	ackRuntimeTurn,
	claimRuntimeTurn,
	registerRuntimeAgent,
	writeRuntimeReply,
	type AbilityRequest,
	type RuntimeTurn,
} from '../../a2a/runtime';
import type { SiteConversationSend, SiteResponsePolicy } from '../../types';
import { siteAgentEndpoint } from './agent';

type SiteAuth = Parameters< typeof siteAgentEndpoint >[ 0 ];

// The site's Abilities REST API as the signed-in user. WordPress.com passes a hosted site's own REST
// routes through its Jetpack bridge, which takes the route and its query in `path`, the method in
// `_method`, and wraps a successful answer in `data`.
function abilityRequest( { token, blogId }: SiteAuth, signal?: AbortSignal ): AbilityRequest {
	const bridge = `https://public-api.wordpress.com/rest/v1.1/jetpack-blogs/${ blogId }/rest-api/`;
	return async ( ability, input ) => {
		const method = abilityMethod( ability );
		const path = memberAbilityPath( ability, input ).replace( '?', '&' );
		const read = method === 'GET';
		const response = await fetch(
			read ? `${ bridge }?${ new URLSearchParams( { path, json: 'true' } ) }` : bridge,
			{
				method: read ? 'GET' : 'POST',
				headers: { Authorization: `Bearer ${ token }`, 'Content-Type': 'application/json' },
				body: read
					? undefined
					: JSON.stringify( {
							path: method === 'DELETE' ? `${ path }&_method=delete` : path,
							...( method === 'POST' ? { body: JSON.stringify( { input } ) } : {} ),
							json: true,
					  } ),
				redirect: 'error',
				signal,
			}
		);
		const body: unknown = await response.json().catch( () => undefined );
		return {
			status: response.status,
			body: response.ok ? ( body as { data?: unknown } | undefined )?.data : body,
		};
	};
}

const memberRequest = ( auth: SiteAuth ): MemberRequest => abilityRequest( auth );

export const registerSiteRuntimeAgent = (
	auth: SiteAuth,
	agent: Parameters< typeof registerRuntimeAgent >[ 1 ]
) => registerRuntimeAgent( abilityRequest( auth ), agent );
export const claimSiteRuntimeTurn = (
	auth: SiteAuth,
	runtimeId: string,
	waitSeconds?: number,
	signal?: AbortSignal
) => claimRuntimeTurn( abilityRequest( auth, signal ), runtimeId, waitSeconds );
export const writeSiteRuntimeReply = (
	auth: SiteAuth,
	turn: RuntimeTurn,
	reply: Parameters< typeof writeRuntimeReply >[ 2 ]
) => writeRuntimeReply( abilityRequest( auth ), turn, reply );
export const ackSiteRuntimeTurn = ( auth: SiteAuth, turn: RuntimeTurn ) =>
	ackRuntimeTurn( abilityRequest( auth ), turn );

// The account's username names its Studio agent on a site (`studio-<username>`).
export async function getWpcomUsername( token: string ): Promise< string > {
	const response = await fetch( 'https://public-api.wordpress.com/rest/v1.1/me?fields=username', {
		headers: { Authorization: `Bearer ${ token }` },
	} );
	const body = ( await response.json().catch( () => undefined ) ) as { username?: unknown };
	if ( ! response.ok || typeof body?.username !== 'string' ) {
		throw new Error( `Could not read the WordPress.com account (HTTP ${ response.status }).` );
	}
	return body.username;
}

export const listSiteConversationMembers = ( auth: SiteAuth, id: string ) =>
	listMembers( memberRequest( auth ), id );
export const updateSiteConversationMember = (
	auth: SiteAuth,
	id: string,
	member: string,
	policy: SiteResponsePolicy
) => updateMember( memberRequest( auth ), id, member, policy );
export const sendSiteConversationMessage = (
	auth: SiteAuth,
	id: string,
	input: SiteConversationSend
) => sendA2AConversationMessage( siteAgentEndpoint( auth ), id, input );

export function listSiteConversations( auth: SiteAuth, signal?: AbortSignal ) {
	return listA2AConversations( siteAgentEndpoint( auth ), signal );
}

export function getSiteConversation( auth: SiteAuth, contextId: string, signal?: AbortSignal ) {
	return getA2AConversation( siteAgentEndpoint( auth ), contextId, signal );
}
