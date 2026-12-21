import { createStudioChatRuntime, registerChatAgentRuntime } from '@studio/agent/core/chat-agents';
import { createAgent, prepareGalleryEdit, type StudioAgentHost } from '@studio/agent/node';
import { STUDIO_AGENT, type ChatAgentHost } from '@studio/agent/protocol/chat-agents';
import { createSiteChatRuntime } from '@studio/providers/wpcom/browser';
import { resolveAiConnection, resolveSiteAgent } from 'cli/ai/auth';
import type { SessionManager } from '@earendil-works/pi-coding-agent';
import type { AiModelId, AiProviderId } from '@studio/providers';

// What a CLI turn hands the Studio runtime beyond the shared services.
export interface CliChatHost extends ChatAgentHost {
	agentHost: StudioAgentHost;
	session: SessionManager;
	provider: AiProviderId;
	model: AiModelId;
}

registerChatAgentRuntime( 'site', createSiteChatRuntime( resolveSiteAgent ) );
registerChatAgentRuntime(
	STUDIO_AGENT.runtime,
	createStudioChatRuntime( {
		host: ( { host } ) => ( host as CliChatHost ).agentHost,
		model: async ( { host } ) => ( host as CliChatHost ).model,
		connect: ( model, { host, sessionId }, thinking ) =>
			resolveAiConnection( ( host as CliChatHost ).provider, model, { sessionId, thinking } ),
		runPi: ( host, options ) => {
			const { session } = options.chatHost as CliChatHost;
			return createAgent( { host } ).runTurn( { ...options, session } );
		},
		prepareLocalGalleryEdit: prepareGalleryEdit,
	} )
);
