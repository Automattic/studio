import { isSiteApprovalAction, runSiteApprovalAction } from './site-approvals';
import { isSiteAutomationAction, runSiteAutomationAction } from './site-automations';
import { isSiteChannelAction, runSiteChannelAction } from './site-channels';
import { uploadSiteConversationFile } from './site-file-upload';
import { isSiteMemberAction, runSiteMemberAction, type RunAbility } from './site-members';
import type {
	SiteApprovalAction,
	SiteAutomationAction,
	SiteChannelAction,
	SiteMemberAction,
} from './types';

/** What a person can do with a WordPress site's conversations and bots, besides reading and writing. */
export type SiteConversationAction =
	| SiteMemberAction
	| SiteApprovalAction
	| SiteAutomationAction
	| SiteChannelAction
	| 'uploadConversationFile';

export function isSiteConversationAction( name: string ): name is SiteConversationAction {
	return (
		name === 'uploadConversationFile' ||
		isSiteMemberAction( name ) ||
		isSiteApprovalAction( name ) ||
		isSiteAutomationAction( name ) ||
		isSiteChannelAction( name )
	);
}

export function runSiteConversationAction(
	action: SiteConversationAction,
	input: Record< string, string >,
	runAbility: RunAbility,
	hasAbility: ( name: string ) => Promise< boolean >
) {
	if ( action === 'uploadConversationFile' ) return uploadSiteConversationFile( input, runAbility );
	if ( isSiteChannelAction( action ) )
		return runSiteChannelAction( action, input, runAbility, hasAbility );
	if ( isSiteAutomationAction( action ) )
		return runSiteAutomationAction( action, input, runAbility );
	return isSiteApprovalAction( action )
		? runSiteApprovalAction( action, input, runAbility )
		: runSiteMemberAction( action, input, runAbility );
}
