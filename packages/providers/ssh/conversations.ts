import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { parseSiteConversation, parseSiteConversationList } from '../site-conversations';
import { resolveSiteAgentAuth } from './agent';

async function runAbility( id: string, ability: string, input: object, signal?: AbortSignal ) {
	const auth = await resolveSiteAgentAuth( id, { signal } );
	const url = `${ auth.origin }/wp-json/wp-abilities/v1/abilities/${ ability }/run`;
	const request = ( headers: Record< string, string > ) =>
		fetch( url, {
			method: 'POST',
			headers: { ...headers, 'Content-Type': 'application/json' },
			body: JSON.stringify( { input } ),
			redirect: 'error',
			signal,
		} );
	let response = await request( auth.headers );
	if ( response.status === 401 ) {
		response = await request( await auth.refreshHeaders( signal ) );
	}
	if ( response.status === 401 || response.status === 403 ) {
		throw new RemoteSiteError(
			__( 'The site didn’t accept WordPress Studio’s credentials for its conversations.' ),
			'ssh_conversations_auth'
		);
	}
	if ( response.status === 404 ) {
		throw new RemoteSiteError(
			__( 'This site doesn’t share its agent’s conversations. Update the site’s Agents API.' ),
			'ssh_conversations_unsupported'
		);
	}
	if ( ! response.ok ) {
		throw new RemoteSiteError(
			__( 'The site’s conversations could not load.' ),
			'ssh_conversations'
		);
	}
	return response.json() as Promise< unknown >;
}

export async function listSiteConversations( id: string, signal?: AbortSignal ) {
	return parseSiteConversationList(
		await runAbility( id, 'agents/list-conversation-sessions', { limit: 50 }, signal ),
		'ssh_conversations_response'
	);
}

export async function getSiteConversation( id: string, sessionId: string, signal?: AbortSignal ) {
	return parseSiteConversation(
		sessionId,
		await runAbility( id, 'agents/get-conversation-session', { session_id: sessionId }, signal ),
		'ssh_conversations_response'
	);
}
