import { isSiteApprovalAction, runSiteApprovalAction } from './site-approvals';
import { isSiteAutomationAction, runSiteAutomationAction } from './site-automations';
import { isSiteBotToolsAction, runSiteBotToolsAction } from './site-bot-tools';
import { isSiteChannelAction, runSiteChannelAction } from './site-channels';
import { uploadSiteConversationFile } from './site-file-upload';
import { isSiteMemberAction, runSiteMemberAction, type RunAbility } from './site-members';
import { getSiteOrganization, updateSiteOrganization } from './site-organization';
import type {
	SiteApprovalAction,
	SiteAutomationAction,
	SiteBotToolsAction,
	SiteChannelAction,
	SiteMemberAction,
} from './types';

/** What a person can do with a WordPress site's conversations and bots, besides reading and writing. */
export type SiteConversationAction =
	| SiteMemberAction
	| SiteApprovalAction
	| SiteAutomationAction
	| SiteBotToolsAction
	| SiteChannelAction
	| 'getOrganization'
	| 'updateOrganization'
	| 'uploadConversationFile';

export function isSiteConversationAction( name: string ): name is SiteConversationAction {
	return (
		name === 'getOrganization' ||
		name === 'updateOrganization' ||
		name === 'uploadConversationFile' ||
		isSiteMemberAction( name ) ||
		isSiteApprovalAction( name ) ||
		isSiteAutomationAction( name ) ||
		isSiteBotToolsAction( name ) ||
		isSiteChannelAction( name )
	);
}

export function runSiteConversationAction(
	action: SiteConversationAction,
	input: Record< string, string >,
	runAbility: RunAbility
) {
	if ( action === 'getOrganization' ) return getSiteOrganization( runAbility );
	if ( action === 'updateOrganization' ) return updateSiteOrganization( input, runAbility );
	if ( action === 'uploadConversationFile' ) return uploadSiteConversationFile( input, runAbility );
	if ( isSiteChannelAction( action ) ) return runSiteChannelAction( action, input, runAbility );
	if ( isSiteAutomationAction( action ) )
		return runSiteAutomationAction( action, input, runAbility );
	if ( isSiteBotToolsAction( action ) ) return runSiteBotToolsAction( action, input, runAbility );
	return isSiteApprovalAction( action )
		? runSiteApprovalAction( action, input, runAbility )
		: runSiteMemberAction( action, input, runAbility );
}
