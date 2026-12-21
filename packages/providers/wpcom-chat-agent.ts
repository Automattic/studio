import { registerChatAgentProvider, type ChatAgentDefinition } from './chat-agents';

export function wpcomChatAgent(
	siteId: string,
	selection: { agentId: string; name?: string; model?: string; avatar?: string }
): ChatAgentDefinition {
	return {
		id: `agent:site:${ siteId }:${ selection.agentId }`,
		kind: 'agent',
		provider: 'site',
		name: selection.name || 'Site agent',
		avatar: selection.avatar,
		config: { siteId, agentId: selection.agentId, model: selection.model },
		policy: { respond: 'always' },
	};
}

export function siteAgentSelection( member: ChatAgentDefinition, siteId: string | undefined ) {
	const config = member.config;
	if (
		member.provider !== 'site' ||
		! siteId ||
		config?.siteId !== siteId ||
		typeof config.agentId !== 'string'
	)
		return;
	return {
		siteId,
		agentId: config.agentId,
		model: typeof config.model === 'string' ? config.model : undefined,
	};
}

registerChatAgentProvider( 'site', {
	listAgents: ( { siteId, agents } ) =>
		siteId
			? ( agents ?? [] ).map( ( agent ) =>
					wpcomChatAgent( siteId, {
						agentId: agent.id,
						name: agent.name,
						avatar: agent.icon,
						model: agent.defaultModel,
					} )
			  )
			: [],
	resolveAgent: ( id, { siteId } ) =>
		siteId && id === `agent:site:${ siteId }:site-agent`
			? wpcomChatAgent( siteId, { agentId: 'site-agent' } )
			: undefined,
	isAvailable: ( member, { siteId } ) => !! siteAgentSelection( member, siteId ),
	async runTurn( member, context, run ) {
		const config = siteAgentSelection( member, context.siteId );
		if ( ! config || ! context.connectRemote )
			throw new Error( `Site agent unavailable: ${ member.id }` );
		return run(
			await context.connectRemote( config.siteId, {
				agentId: config.agentId,
				model: config.model,
				sessionId: context.sessionId,
			} )
		);
	},
} );
