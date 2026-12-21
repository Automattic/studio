import type { AiConnection, SiteAgent } from './types';

export interface ChatAgentDefinition {
	id: `agent:${ string }`;
	kind: 'agent';
	name: string;
	avatar?: string;
	provider: string;
	config?: Record< string, unknown >;
	policy: { respond: 'always' | 'mention' | 'never' };
}

interface TurnContext {
	sessionId: string;
	siteId?: string;
	connectStudio(): Promise< AiConnection >;
	connectRemote?(
		siteId: string,
		options: { agentId: string; sessionId: string; model?: string }
	): Promise< AiConnection >;
}

interface ChatAgentProvider {
	runTurn< T >(
		member: ChatAgentDefinition,
		context: TurnContext,
		run: ( connection: AiConnection ) => T
	): Promise< T >;
	listAgents?( context: { siteId?: string; agents?: SiteAgent[] } ): ChatAgentDefinition[];
	resolveAgent?( id: string, context: { siteId?: string } ): ChatAgentDefinition | undefined;
	isAvailable?( member: ChatAgentDefinition, context: { siteId?: string } ): boolean;
}

const providers = new Map< string, ChatAgentProvider >();

export function registerChatAgentProvider( provider: string, implementation: ChatAgentProvider ) {
	providers.set( provider, implementation );
	return () => {
		if ( providers.get( provider ) === implementation ) providers.delete( provider );
	};
}

export function listChatAgents( context: { siteId?: string; agents?: SiteAgent[] } ) {
	return [ ...providers.values() ].flatMap(
		( provider ) => provider.listAgents?.( context ) ?? []
	);
}

export function resolveChatAgent( id: string, siteId?: string ) {
	return (
		listChatAgents( { siteId } ).find( ( agent ) => agent.id === id ) ??
		[ ...providers.values() ]
			.map( ( provider ) => provider.resolveAgent?.( id, { siteId } ) )
			.find( Boolean )
	);
}

export function isChatAgentAvailable( member: ChatAgentDefinition, siteId?: string ) {
	return providers.get( member.provider )?.isAvailable?.( member, { siteId } ) ?? true;
}

export async function runChatAgentTurn< T >(
	member: ChatAgentDefinition,
	context: TurnContext,
	run: ( connection: AiConnection ) => T
) {
	const provider = providers.get( member.provider );
	if ( ! provider ) throw new Error( `Unknown chat agent provider: ${ member.provider }` );
	return provider.runTurn( member, context, run );
}

export const STUDIO_AGENT = {
	id: 'agent:studio',
	kind: 'agent',
	name: 'WordPress Studio',
	provider: 'studio',
	policy: { respond: 'always' },
} as const satisfies ChatAgentDefinition;

registerChatAgentProvider( 'studio', {
	async runTurn( _member, context, run ) {
		return run( await context.connectStudio() );
	},
	listAgents: () => [ STUDIO_AGENT ],
} );
