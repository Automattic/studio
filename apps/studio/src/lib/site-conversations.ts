import { readAuthToken } from '@studio/common/lib/auth-token';
import { getKeychain } from '@studio/common/lib/keychain';
import { getSavedRemoteSites } from '@studio/common/lib/remote-sites';
import { isSiteConversationsEnabled } from '@studio/common/lib/site-conversations';
import { parseRemoteSite, RemoteSiteError } from '@studio/providers';
import {
	getSiteConversation as readSshConversation,
	listSiteConversations as readSshConversations,
	setSshAgentHost,
} from '@studio/providers/services';
import {
	getSiteConversation as readWpcomConversation,
	listSiteConversations as readWpcomConversations,
} from '@studio/providers/wpcom/browser';
import { __ } from '@wordpress/i18n';

async function resolveSite( siteId: string ) {
	if ( ! isSiteConversationsEnabled() ) {
		throw new Error( 'Site conversations are not enabled.' );
	}
	const { provider, identifier } = parseRemoteSite( siteId );
	if ( provider === 'ssh' && identifier ) {
		setSshAgentHost( {
			findSite: async ( id ) =>
				( await getSavedRemoteSites( 'ssh' ) ).find( ( site ) => site.id === id ),
			getKeychain,
		} );
		return { provider, id: identifier } as const;
	}
	if ( provider === 'wpcom' && identifier && /^\d+$/.test( identifier ) ) {
		const token = ( await readAuthToken() )?.accessToken;
		if ( ! token ) {
			throw new RemoteSiteError(
				__( 'Log in to WordPress.com first.' ),
				'wpcom_conversations_auth'
			);
		}
		return { provider, auth: { token, blogId: Number( identifier ) } } as const;
	}
	throw new RemoteSiteError( __( 'This site does not support agent conversations.' ) );
}

export async function listSiteConversations( siteId: string ) {
	const site = await resolveSite( siteId );
	return site.provider === 'ssh'
		? readSshConversations( site.id )
		: readWpcomConversations( site.auth );
}

export async function getSiteConversation( siteId: string, conversationId: string ) {
	const site = await resolveSite( siteId );
	return site.provider === 'ssh'
		? readSshConversation( site.id, conversationId )
		: readWpcomConversation( site.auth, conversationId );
}
