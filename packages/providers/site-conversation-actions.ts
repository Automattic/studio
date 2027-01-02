import { isSiteApprovalAction, runSiteApprovalAction } from './site-approvals';
import { isSiteAutomationAction, runSiteAutomationAction } from './site-automations';
import { isSiteBotToolsAction, runSiteBotToolsAction } from './site-bot-tools';
import { createSiteBot, deleteSiteBot, readSiteBot, updateSiteBot } from './site-bots';
import { isSiteChannelAction, readBotChatStatus, runSiteChannelAction } from './site-channels';
import { uploadSiteConversationFile } from './site-file-upload';
import {
	isSiteKnowledgeAction,
	runSiteKnowledgeAction,
	type SiteKnowledgeAction,
} from './site-knowledge';
import { isSiteMemberAction, runSiteMemberAction, type RunAbility } from './site-members';
import { getSiteOrganization, updateSiteOrganization } from './site-organization';
import { canChatWithBot, requestSiteWait } from './site-waits';
import type {
	AgentClient,
	SiteApprovalAction,
	SiteAutomationAction,
	SiteBotAction,
	SiteBotToolsAction,
	SiteChannelAction,
	SiteMemberAction,
} from './types';

/** What a person can do with a WordPress site's conversations and bots, besides reading and writing. */
export type SiteConversationAction =
	| SiteMemberAction
	| SiteApprovalAction
	| SiteAutomationAction
	| SiteBotAction
	| SiteBotToolsAction
	| SiteChannelAction
	| SiteKnowledgeAction
	| 'getOrganization'
	| 'updateOrganization'
	| 'uploadConversationFile'
	| 'requestChatWait'
	| 'readBotChatStatus'
	| 'canChatWithBot';

export function isSiteConversationAction( name: string ): name is SiteConversationAction {
	return (
		name === 'createBot' ||
		name === 'readBot' ||
		name === 'updateBot' ||
		name === 'deleteBot' ||
		name === 'getOrganization' ||
		name === 'updateOrganization' ||
		name === 'uploadConversationFile' ||
		name === 'requestChatWait' ||
		name === 'readBotChatStatus' ||
		name === 'canChatWithBot' ||
		isSiteMemberAction( name ) ||
		isSiteApprovalAction( name ) ||
		isSiteAutomationAction( name ) ||
		isSiteBotToolsAction( name ) ||
		isSiteChannelAction( name ) ||
		isSiteKnowledgeAction( name )
	);
}

export function runSiteConversationAction(
	action: SiteConversationAction,
	input: Record< string, string >,
	runAbility: RunAbility,
	client?: AgentClient
) {
	if ( isSiteKnowledgeAction( action ) ) return runSiteKnowledgeAction( action, input, runAbility );
	if ( action === 'canChatWithBot' ) return canChatWithBot( input, runAbility );
	if ( action === 'requestChatWait' ) return requestSiteWait( input, runAbility );
	if ( action === 'readBotChatStatus' ) return readBotChatStatus( input, runAbility );
	if ( action === 'getOrganization' ) return getSiteOrganization( runAbility );
	if ( action === 'updateOrganization' ) return updateSiteOrganization( input, runAbility );
	if ( action === 'uploadConversationFile' ) return uploadSiteConversationFile( input, runAbility );
	if ( isSiteChannelAction( action ) )
		return runSiteChannelAction( action, input, runAbility, client );
	if ( isSiteAutomationAction( action ) )
		return runSiteAutomationAction( action, input, runAbility );
	if ( action === 'createBot' ) return createSiteBot( input, runAbility );
	if ( action === 'readBot' ) return readSiteBot( input, runAbility );
	if ( action === 'updateBot' ) return updateSiteBot( input, runAbility );
	if ( action === 'deleteBot' ) return deleteSiteBot( input, runAbility );
	if ( isSiteBotToolsAction( action ) ) return runSiteBotToolsAction( action, input, runAbility );
	return isSiteApprovalAction( action )
		? runSiteApprovalAction( action, input, runAbility )
		: runSiteMemberAction( action, input, runAbility );
}
