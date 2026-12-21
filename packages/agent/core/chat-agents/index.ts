import {
	chatAuthor,
	decideResponders,
	STUDIO_AGENT,
	type ChatAgentDefinition,
	type ChatAgentDiscovery,
	type ChatAgentRuntime,
	type ChatMember,
	type ChatTurnContext,
	type ChatTurnResult,
} from '../../protocol/chat-agents';

const runtimes = new Map< string, ChatAgentRuntime >();

export function registerChatAgentRuntime( name: string, runtime: ChatAgentRuntime ) {
	runtimes.set( name, runtime );
	return () => {
		if ( runtimes.get( name ) === runtime ) runtimes.delete( name );
	};
}

function isAvailable( member: ChatAgentDefinition, discovery: ChatAgentDiscovery ) {
	return runtimes.get( member.runtime )?.isAvailable?.( member, discovery ) ?? true;
}

async function runChatAgentTurn( member: ChatAgentDefinition, context: ChatTurnContext ) {
	const runtime = runtimes.get( member.runtime );
	if ( ! runtime ) throw new Error( `Unknown chat agent runtime: ${ member.runtime }` );
	return runtime.runTurn( member, context );
}

export async function runChatResponders( {
	members,
	discovery,
	context,
	readEntries,
	saveMembers,
	beforeTurn,
	afterTurn,
}: {
	members: ChatMember[];
	discovery: ChatAgentDiscovery;
	context: Omit< ChatTurnContext, 'entries' >;
	readEntries(): Promise< ChatTurnContext[ 'entries' ] >;
	saveMembers( members: ChatMember[] ): Promise< unknown >;
	beforeTurn?(
		member: ChatAgentDefinition,
		members: ChatMember[],
		entries: ChatTurnContext[ 'entries' ]
	): Partial< Pick< ChatTurnContext, 'host' | 'setSteer' | 'emit' > >;
	afterTurn?( result: ChatTurnResult ): boolean | void;
} ): Promise< ChatTurnResult > {
	const resolve = async ( mentions: ChatTurnContext[ 'mentions' ] ) => {
		let roster = members;
		for ( const { type, id } of mentions ?? [] ) {
			if ( type !== 'agent' || roster.some( ( member ) => member.id === id ) ) continue;
			let resolved: ChatAgentDefinition | undefined;
			for ( const runtime of runtimes.values() ) {
				resolved =
					runtime.resolveAgent?.( id, discovery ) ??
					runtime.listAgents?.( discovery ).find( ( agent ) => agent.id === id );
				if ( resolved ) break;
			}
			if ( ! resolved && context.host.listSiteAgents ) {
				discovery = { ...discovery, agents: await context.host.listSiteAgents() };
				for ( const runtime of runtimes.values() ) {
					resolved = runtime.listAgents?.( discovery ).find( ( agent ) => agent.id === id );
					if ( resolved ) break;
				}
			}
			if ( resolved && isAvailable( resolved, discovery ) )
				roster = [ ...roster, { ...resolved, policy: { respond: 'mention' } } ];
		}
		if ( roster !== members ) await saveMembers( roster );
		members = roster;
	};
	const decide = (
		author: ChatTurnContext[ 'author' ],
		mentions: ChatTurnContext[ 'mentions' ],
		depth = 0
	) => {
		const available = members.filter(
			( member ) => member.kind === 'person' || isAvailable( member, discovery )
		);
		if (
			members.some( ( member ) => member.kind === 'agent' ) &&
			! available.some( ( member ) => member.kind === 'agent' )
		)
			available.push( STUDIO_AGENT );
		return decideResponders( { members: available, author, mentions, depth } );
	};
	await resolve( context.mentions );
	const queue = decide( context.author, context.mentions ).map( ( member ) => ( {
		member,
		depth: 0,
	} ) );
	let result: ChatTurnResult = { status: 'success' };
	for ( const { member, depth } of queue ) {
		if ( context.signal.aborted ) break;
		const entries = await readEntries();
		if ( context.signal.aborted ) break;
		const callbacks = beforeTurn?.( member, members, entries );
		result = await runChatAgentTurn( member, { ...context, entries, ...callbacks } );
		const stop = afterTurn?.( result );
		if ( context.signal.aborted || result.status !== 'success' || stop ) break;
		if ( depth < 3 && result.mentions?.length ) {
			await resolve( result.mentions );
			queue.push(
				...decide( chatAuthor( member ), result.mentions, depth ).map( ( member ) => ( {
					member,
					depth: depth + 1,
				} ) )
			);
		}
	}
	return context.signal.aborted ? { status: 'interrupted' } : result;
}

export { createStudioChatRuntime } from './studio';
