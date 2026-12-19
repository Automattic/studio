import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from '../../errors';
import { parseSiteConversation, parseSiteConversationList } from '../../site-conversations';

type SiteAuth = { token: string; blogId: number };

async function readConversations(
	{ token, blogId }: SiteAuth,
	path: string,
	signal?: AbortSignal
): Promise< unknown > {
	const endpoint = `https://public-api.wordpress.com/wpcom/v2/sites/${ blogId }/ai/agent/site-agent/conversations`;
	const response = await fetch( `${ endpoint }${ path }`, {
		method: 'GET',
		headers: { Authorization: `Bearer ${ token }` },
		redirect: 'error',
		signal,
	} );
	if ( response.status === 403 ) {
		throw new RemoteSiteError(
			__( 'This site doesn’t have an agent that shares conversations with your account.' ),
			'wpcom_conversations_forbidden'
		);
	}
	if ( response.status === 501 ) {
		throw new RemoteSiteError(
			__( 'This site doesn’t share its agent’s conversations. Update the site’s agent plugins.' ),
			'wpcom_conversations_unsupported'
		);
	}
	if ( response.status === 502 ) {
		throw new RemoteSiteError(
			__( 'The site failed to load its agent’s conversations. Try again.' ),
			'wpcom_conversations_site_failed'
		);
	}
	if ( ! response.ok ) {
		throw new RemoteSiteError(
			__( 'The site’s conversations could not load.' ),
			'wpcom_conversations'
		);
	}
	return response.json() as Promise< unknown >;
}

export async function listSiteConversations( auth: SiteAuth, signal?: AbortSignal ) {
	return parseSiteConversationList(
		await readConversations( auth, '?limit=50&offset=0', signal ),
		'wpcom_conversations_response'
	);
}

export async function getSiteConversation(
	auth: SiteAuth,
	sessionId: string,
	signal?: AbortSignal
) {
	return parseSiteConversation(
		sessionId,
		await readConversations(
			auth,
			`/${ encodeURIComponent( sessionId ) }?cursor=0&limit=100`,
			signal
		),
		'wpcom_conversations_response'
	);
}
