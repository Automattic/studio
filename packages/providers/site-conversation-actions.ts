import { isSiteApprovalAction, runSiteApprovalAction } from './site-approvals';
import { isSiteChannelAction, runSiteChannelAction } from './site-channels';
import { isSiteMemberAction, runSiteMemberAction, type RunAbility } from './site-members';
import type { SiteApprovalAction, SiteChannelAction, SiteMemberAction } from './types';

/** What a person can do in a conversation a WordPress site keeps, besides reading and writing. */
export type SiteConversationAction = SiteMemberAction | SiteApprovalAction | SiteChannelAction;

export function isSiteConversationAction( name: string ): name is SiteConversationAction {
	return isSiteMemberAction( name ) || isSiteApprovalAction( name ) || isSiteChannelAction( name );
}

export function runSiteConversationAction(
	action: SiteConversationAction,
	input: Record< string, string >,
	runAbility: RunAbility,
	hasAbility: ( name: string ) => Promise< boolean >
) {
	if ( isSiteChannelAction( action ) )
		return runSiteChannelAction( action, input, runAbility, hasAbility );
	return isSiteApprovalAction( action )
		? runSiteApprovalAction( action, input, runAbility )
		: runSiteMemberAction( action, input, runAbility );
}
