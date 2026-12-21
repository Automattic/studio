import { parseRemoteSite, RemoteSiteError } from '@studio/providers';
import {
	getSiteConversation as readConversation,
	listSiteConversations as readConversations,
} from '@studio/providers/wpcom/browser';
import { __ } from '@wordpress/i18n';

export function isBrowserSiteConversationsEnabled(): boolean {
	try {
		return localStorage.getItem( 'studio:site-conversations' ) === '1';
	} catch {
		return false;
	}
}

function siteAuth( token: string, siteId: string ) {
	const { provider, identifier } = parseRemoteSite( siteId );
	if ( provider !== 'wpcom' || ! identifier || ! /^\d+$/.test( identifier ) ) {
		throw new RemoteSiteError( __( 'This site does not support agent conversations.' ) );
	}
	return { token, blogId: Number( identifier ) };
}

export async function listSiteConversations( token: string, siteId: string ) {
	return readConversations( siteAuth( token, siteId ) );
}

export async function getSiteConversation( token: string, siteId: string, conversationId: string ) {
	return readConversation( siteAuth( token, siteId ), conversationId );
}
