import { isStudioCustomEntryOfType } from './entry-types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface ChatAuthor {
	id: string;
	kind: 'person' | 'agent';
	name?: string;
}

export type ChatMember =
	| ( ChatAuthor & { kind: 'person' } )
	| ( ChatAuthor & { kind: 'agent'; agent: 'studio' } )
	| ( ChatAuthor & {
			kind: 'agent';
			agent: 'site';
			siteId: string;
			agentId: string;
			model?: string;
	  } );

export type ChatAgent = Extract< ChatMember, { kind: 'agent' } >;

export const CHAT_PERSON = { id: 'person:local', kind: 'person' } as const;
export const STUDIO_AGENT = { id: 'agent:studio', kind: 'agent', agent: 'studio' } as const;

export function siteChatAgent(
	siteId: string,
	selection: { agentId: string; model?: string; name?: string }
): Extract< ChatAgent, { agent: 'site' } > {
	const { agentId, model, name } = selection;
	return {
		id: `agent:site:${ siteId }:${ agentId }`,
		kind: 'agent',
		agent: 'site',
		siteId,
		agentId,
		model,
		name,
	};
}

export function chatAuthor( { id, kind, name }: ChatAuthor ): ChatAuthor {
	return { id, kind, ...( name ? { name } : {} ) };
}

export function chatPerson(
	account?: { id: number; displayName?: string } | null
): Extract< ChatMember, { kind: 'person' } > {
	return typeof account?.id === 'number'
		? {
				id: `person:wpcom:${ account.id }`,
				kind: 'person',
				...( account.displayName ? { name: account.displayName } : {} ),
		  }
		: CHAT_PERSON;
}

export function getChatMembers(
	entries: readonly SessionEntry[],
	remoteSite?: string
): ChatMember[] {
	for ( let i = entries.length - 1; i >= 0; i-- ) {
		const entry = entries[ i ];
		if (
			isStudioCustomEntryOfType( entry, 'studio.chat_members' ) &&
			Array.isArray( entry.data?.members ) &&
			entry.data.members.every(
				( member ) =>
					typeof member?.id === 'string' &&
					( member.kind === 'person' ||
						( member.kind === 'agent' &&
							( member.agent === 'studio' ||
								( member.agent === 'site' &&
									typeof member.siteId === 'string' &&
									typeof member.agentId === 'string' ) ) ) )
			)
		) {
			return entry.data.members;
		}
		if (
			isStudioCustomEntryOfType( entry, 'studio.site_agent' ) &&
			remoteSite &&
			entry.data?.siteId === remoteSite
		) {
			const agentId =
				entry.data.agentId || ( remoteSite.startsWith( 'wpcom:' ) ? 'site-agent' : '' );
			if ( agentId )
				return [ CHAT_PERSON, siteChatAgent( remoteSite, { agentId, model: entry.data.model } ) ];
		}
	}
	return [ CHAT_PERSON, STUDIO_AGENT ];
}

export function getChatResponders(
	entries: readonly SessionEntry[],
	remoteSite?: string
): ChatAgent[] {
	const responders = getChatMembers( entries, remoteSite ).filter(
		( member ): member is ChatAgent =>
			member.kind === 'agent' &&
			( member.agent === 'studio' || ( member.agent === 'site' && member.siteId === remoteSite ) )
	);
	// A chat moved off a site must not call the old site's agent.
	return responders.length ? responders : [ STUDIO_AGENT ];
}

type SiteSelection = { agentId: string; model?: string; name?: string };

export function remoteChatMembers(
	siteId: string,
	siteAgent?: SiteSelection & { includeStudio?: boolean },
	responders: Array< 'studio' | SiteSelection > = siteAgent
		? [ ...( siteAgent.includeStudio ? [ 'studio' as const ] : [] ), siteAgent ]
		: [ 'studio' ]
): ChatMember[] {
	const members: ChatMember[] = [ CHAT_PERSON ];
	if ( ! Array.isArray( responders ) )
		throw new Error( 'Chat responders must be an ordered list.' );
	for ( const selection of responders ) {
		if (
			selection !== 'studio' &&
			( typeof selection?.agentId !== 'string' ||
				! selection.agentId.trim() ||
				( selection.model !== undefined && typeof selection.model !== 'string' ) ||
				( selection.name !== undefined && typeof selection.name !== 'string' ) )
		) {
			throw new Error( 'Invalid chat agent.' );
		}
		const agent = selection === 'studio' ? STUDIO_AGENT : siteChatAgent( siteId, selection );
		if ( ! members.some( ( member ) => member.id === agent.id ) ) members.push( agent );
	}
	if ( members.length === 1 ) throw new Error( 'A chat needs at least one responding agent.' );
	return members;
}

export function withSiteAgentModel(
	members: ChatMember[],
	siteId: string,
	model: string
): ChatMember[] {
	const agent = members.find(
		( member ) => member.kind === 'agent' && member.agent === 'site' && member.siteId === siteId
	);
	if ( ! agent ) throw new Error( 'This chat has no site agent.' );
	return members.map( ( member ) => ( member === agent ? { ...member, model } : member ) );
}

export const AGENT_REPLY_CONTEXT = 'studio.agent_reply';

// An additive extension to pi messages, retained in JSONL and in the streaming events.
export interface ChatMessageAttribution {
	author?: ChatAuthor;
	// The stable input ID of the human message this response belongs to, not a pi entry ID.
	inReplyTo?: string;
}

export function messageAttribution( message: object ): ChatMessageAttribution {
	const { author, inReplyTo } = message as ChatMessageAttribution;
	return {
		author:
			author?.id && ( author.kind === 'person' || author.kind === 'agent' ) ? author : undefined,
		inReplyTo,
	};
}
