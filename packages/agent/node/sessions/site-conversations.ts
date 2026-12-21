import type { SiteConversationSend, SiteResponsePolicy } from '@studio/providers';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { getKeychain } from '@studio/common/lib/keychain';
import { getSavedRemoteSites } from '@studio/common/lib/remote-sites';
import { isSiteConversationsEnabled } from '@studio/common/lib/site-conversations';
import { parseRemoteSite, RemoteSiteError } from '@studio/providers';
import {
	getSiteConversation as readSshConversation,
	listSiteConversations as readSshConversations,
	setSshAgentHost,
	listSiteConversationMembers as SshListSiteConversationMembers,
	updateSiteConversationMember as SshUpdateSiteConversationMember,
	sendSiteConversationMessage as SshSendSiteConversationMessage,
} from '@studio/providers/services';
import {
	getSiteConversation as readWpcomConversation,
	listSiteConversations as readWpcomConversations,
	listSiteConversationMembers as WpcomListSiteConversationMembers,
	updateSiteConversationMember as WpcomUpdateSiteConversationMember,
	sendSiteConversationMessage as WpcomSendSiteConversationMessage,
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

export async function listSiteConversationMembers( siteId: string, contextId: string ) {
	const site = await resolveSite( siteId );
	return site.provider === 'ssh'
		? SshListSiteConversationMembers( site.id, contextId )
		: WpcomListSiteConversationMembers( site.auth, contextId );
}

export async function updateSiteConversationMember(
	siteId: string,
	contextId: string,
	member: string,
	policy: SiteResponsePolicy
) {
	const site = await resolveSite( siteId );
	return site.provider === 'ssh'
		? SshUpdateSiteConversationMember( site.id, contextId, member, policy )
		: WpcomUpdateSiteConversationMember( site.auth, contextId, member, policy );
}

export async function sendSiteConversationMessage(
	siteId: string,
	contextId: string,
	input: SiteConversationSend
) {
	const site = await resolveSite( siteId );
	return site.provider === 'ssh'
		? SshSendSiteConversationMessage( site.id, contextId, input )
		: WpcomSendSiteConversationMessage( site.auth, contextId, input );
}
