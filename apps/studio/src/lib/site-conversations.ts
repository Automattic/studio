import { getKeychain } from '@studio/common/lib/keychain';
import { getSavedRemoteSites } from '@studio/common/lib/remote-sites';
import { isSiteConversationsEnabled } from '@studio/common/lib/site-conversations';
import {
	getSiteConversation as readSiteConversation,
	listSiteConversations as readSiteConversations,
	setSshAgentHost,
} from '@studio/providers/services';
import type { SiteConversation, SiteConversationSummary } from '@studio/providers';

function provideSavedSshSites() {
	if ( ! isSiteConversationsEnabled() ) {
		throw new Error( 'Site conversations are not enabled.' );
	}
	setSshAgentHost( {
		findSite: async ( id ) =>
			( await getSavedRemoteSites( 'ssh' ) ).find( ( site ) => site.id === id ),
		getKeychain,
	} );
}

// `sshSiteId` is the SSH site's own id, without the `ssh:` of a live site's id.
export async function listSiteConversations(
	sshSiteId: string
): Promise< SiteConversationSummary[] > {
	provideSavedSshSites();
	return readSiteConversations( sshSiteId );
}

export async function getSiteConversation(
	sshSiteId: string,
	conversationId: string
): Promise< SiteConversation > {
	provideSavedSshSites();
	return readSiteConversation( sshSiteId, conversationId );
}
