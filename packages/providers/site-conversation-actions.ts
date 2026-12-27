import { isSiteApprovalAction, runSiteApprovalAction } from './site-approvals';
import { isSiteMemberAction, runSiteMemberAction, type RunAbility } from './site-members';
import type { SiteApprovalAction, SiteMemberAction } from './types';

/** What a person can do in a conversation a WordPress site keeps, besides reading and writing. */
export type SiteConversationAction = SiteMemberAction | SiteApprovalAction;

export function isSiteConversationAction( name: string ): name is SiteConversationAction {
	return isSiteMemberAction( name ) || isSiteApprovalAction( name );
}

export function runSiteConversationAction(
	action: SiteConversationAction,
	input: Record< string, string >,
	runAbility: RunAbility
) {
	return isSiteApprovalAction( action )
		? runSiteApprovalAction( action, input, runAbility )
		: runSiteMemberAction( action, input, runAbility );
}
