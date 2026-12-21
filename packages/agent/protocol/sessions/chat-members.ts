import {
	resolveChatAgent,
	isChatAgentAvailable,
	STUDIO_AGENT,
	type ChatAgentDefinition,
} from '@studio/providers';
import { isStudioCustomEntryOfType } from './entry-types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export { STUDIO_AGENT };

export interface ChatAuthor {
	id: string;
	kind: 'person' | 'agent';
	name?: string;
	avatar?: string;
}

export type ChatAgent = ChatAgentDefinition;

export type ChatMember = ChatAgent | ( ChatAuthor & { kind: 'person' } );
export interface ChatMention {
	type: ChatMember[ 'kind' ];
	id: string;
}

export const CHAT_PERSON = { id: 'person:local', kind: 'person' } as const;

export function isChatMember( value: unknown ): value is ChatMember {
	if ( ! value || typeof value !== 'object' ) return false;
	const member = value as Partial< ChatAgent > & { kind?: unknown };
	if (
		typeof member.id !== 'string' ||
		( member.avatar !== undefined && typeof member.avatar !== 'string' )
	)
		return false;
	if ( ( value as { kind?: unknown } ).kind === 'person' )
		return (
			member.id.startsWith( 'person:' ) &&
			( member.name === undefined || typeof member.name === 'string' )
		);
	return (
		member.kind === 'agent' &&
		member.id.startsWith( 'agent:' ) &&
		typeof member.name === 'string' &&
		typeof member.provider === 'string' &&
		( member.policy?.respond === 'always' ||
			member.policy?.respond === 'mention' ||
			member.policy?.respond === 'never' ) &&
		( member.config === undefined ||
			( !! member.config &&
				typeof member.config === 'object' &&
				! Array.isArray( member.config ) ) )
	);
}
export function chatAuthor( { id, kind, name, avatar }: ChatAuthor ): ChatAuthor {
	return { id, kind, ...( name ? { name } : {} ), ...( avatar ? { avatar } : {} ) };
}

export function chatPerson(
	account?: { id: number; displayName?: string; avatarUrl?: string } | null
): Extract< ChatMember, { kind: 'person' } > {
	return typeof account?.id === 'number'
		? {
				id: `person:wpcom:${ account.id }`,
				kind: 'person',
				name: account.displayName,
				avatar: account.avatarUrl,
		  }
		: CHAT_PERSON;
}

// Decode the old entry at the storage boundary, not in the turn runners.
export function legacyChatAgent( data: {
	siteId: string;
	agentId?: string;
	model?: string;
} ): ChatAgent {
	const { siteId, model } = data;
	const agentId = data.agentId || 'site-agent';
	return {
		id: `agent:site:${ siteId }:${ agentId }`,
		kind: 'agent',
		name: 'Site agent',
		provider: 'site',
		config: { siteId, agentId, model },
		policy: { respond: 'always' },
	};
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
			entry.data.members.every( isChatMember )
		) {
			return entry.data.members;
		}
		if (
			isStudioCustomEntryOfType( entry, 'studio.site_agent' ) &&
			entry.data?.siteId === remoteSite &&
			entry.data
		) {
			return [ CHAT_PERSON, legacyChatAgent( entry.data ) ];
		}
	}
	return [ CHAT_PERSON, STUDIO_AGENT ];
}

export function withChatPerson(
	members: ChatMember[],
	person: Extract< ChatMember, { kind: 'person' } >
): ChatMember[] {
	if ( members.some( ( member ) => member.id === person.id ) ) return members;
	const local = members.findIndex( ( member ) => member.id === CHAT_PERSON.id );
	return local < 0
		? [ ...members, person ]
		: members.map( ( member, index ) => ( index === local ? person : member ) );
}

export function decideResponders( {
	members,
	author,
	mentions = [],
	depth = 0,
}: {
	members: readonly ChatMember[];
	author: ChatAuthor;
	mentions?: readonly ChatMention[];
	depth?: number;
} ): ChatAgent[] {
	if ( author.kind === 'agent' && depth >= 3 ) return [];
	return members.filter(
		( member ): member is ChatAgent =>
			member.kind === 'agent' &&
			member.policy.respond !== 'never' &&
			member.id !== author.id &&
			( mentions.length
				? mentions.some( ( mention ) => mention.type === 'agent' && mention.id === member.id )
				: author.kind === 'person' && member.policy.respond === 'always' )
	);
}

export function resolveMentionedMembers(
	members: ChatMember[],
	mentions: readonly ChatMention[] = [],
	siteId?: string
) {
	let roster = members;
	for ( const { type, id } of mentions ) {
		if ( type !== 'agent' || roster.some( ( member ) => member.id === id ) ) continue;
		const agent = resolveChatAgent( id, siteId );
		if ( agent && isChatAgentAvailable( agent, siteId ) )
			roster = [ ...roster, { ...agent, policy: { respond: 'mention' } } ];
	}
	return roster;
}

export function availableChatMembers( members: ChatMember[], siteId?: string ) {
	const available = members.filter(
		( member ) => member.kind === 'person' || isChatAgentAvailable( member, siteId )
	);
	return members.some( ( member ) => member.kind === 'agent' ) &&
		! available.some( ( member ) => member.kind === 'agent' )
		? [ ...available, STUDIO_AGENT ]
		: available;
}

export function validateChatMentions( value: unknown ): ChatMention[] | undefined {
	if ( ! Array.isArray( value ) ) return;
	return value
		.filter(
			( item ): item is ChatMention =>
				( item?.type === 'agent' || item?.type === 'person' ) && typeof item.id === 'string'
		)
		.map( ( { type, id } ) => ( { type, id } ) );
}

// Providers can emit structured mentions; text-only providers can use @agent:<id>.
export function replyMentions( message: { content: { type: string }[] } ) {
	return (
		messageAttribution( message ).mentions ??
		message.content.flatMap( ( part ) => {
			if ( part.type !== 'text' || ! ( 'text' in part ) || typeof part.text !== 'string' )
				return [];
			return Array.from(
				part.text.matchAll( /(?:^|\s)@(agent:[\w:@/+-]+)(?=$|[\s.,!?])/g ),
				( [ , id ] ) => ( { type: 'agent' as const, id } )
			);
		} )
	);
}

export const AGENT_REPLY_CONTEXT = 'studio.agent_reply';

export interface ChatMessageAttribution {
	author?: ChatAuthor;
	inReplyTo?: string;
	mentions?: ChatMention[];
}

export function messageAttribution( message: object ): ChatMessageAttribution {
	const { author, inReplyTo, mentions } = message as ChatMessageAttribution;
	return {
		author:
			author?.id && ( author.kind === 'person' || author.kind === 'agent' ) ? author : undefined,
		inReplyTo,
		mentions,
	};
}
