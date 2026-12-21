export const agentMentionPattern = /@\[([^\]\n]{1,100})\]\(agent:([\w.-]+)\)/g;

export function getAgentMentions( text: string ) {
	const ids = new Set(
		Array.from( text.matchAll( agentMentionPattern ), ( match ) => match[ 2 ] )
	);
	return Array.from( ids, ( id ) => ( { type: 'agent' as const, id } ) );
}
