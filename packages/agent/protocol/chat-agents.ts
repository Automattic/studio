import { isStudioCustomEntryOfType } from './sessions/entry-types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { SiteInfo, AskUserHandler, ShowQuestionsHandler } from '../core/types';
import type { StudioChatImage } from './chat-images';
import type { StudioChatFileAttachment } from './chat-files';
import type { JsonEvent } from './json-events';
import type { ReplyReference } from './reply-reference';
import type { TurnStatus } from './sessions/types';

export interface ChatAgentDefinition {
	id: `agent:${ string }`;
	kind: 'agent';
	name: string;
	avatar?: string;
	runtime: string;
	config?: Record< string, unknown >;
	policy: { respond: 'always' | 'mention' | 'never' };
}

export const STUDIO_AGENT = {
	id: 'agent:studio',
	kind: 'agent',
	name: 'WordPress Studio',
	runtime: 'studio',
	policy: { respond: 'always' },
} as const satisfies ChatAgentDefinition;

export interface ChatAgentDiscovery {
	siteId?: string;
	agents?: readonly { id: string; name: string; icon?: string; defaultModel?: string }[];
}

export interface ChatAgentHost {
	getToken(): Promise< string | undefined >;
	getActiveSite(): Promise< SiteInfo | null | undefined >;
	listSiteAgents?(): Promise< ChatAgentDiscovery[ 'agents' ] >;
	askUser?: AskUserHandler;
	showQuestions?: ShowQuestionsHandler;
	unattended?: boolean;
}

type NewEntry< Entry > = Entry extends SessionEntry
	? Omit< Entry, 'id' | 'parentId' | 'timestamp' >
	: never;
type ChatTurnEntry = NewEntry<
	Extract< SessionEntry, { type: 'message' | 'custom_message' | 'compaction' | 'custom' } >
>;

export interface ChatTurnContext {
	sessionId: string;
	entries: SessionEntry[];
	prompt: string;
	images?: StudioChatImage[];
	files?: StudioChatFileAttachment[];
	mentions?: ChatMention[];
	author: ChatAuthor;
	inReplyTo: string;
	reply?: ReplyReference;
	hasAnnotations?: boolean;
	signal: AbortSignal;
	append( entry: ChatTurnEntry ): Promise< string >;
	emit( event: JsonEvent ): void;
	host: ChatAgentHost;
	// A runtime may accept messages while it is working. The runner controls when steering is offered.
	setSteer?(
		steer: ( text: string, images?: StudioChatImage[] ) => boolean | Promise< boolean >
	): void;
}

export interface ChatTurnResult {
	status: TurnStatus;
	mentions?: ChatMention[];
	errorMessage?: string;
	galleryImportFailed?: boolean;
	hasTool?( name: string ): boolean;
}

export interface ChatAgentRuntime {
	runTurn( member: ChatAgentDefinition, context: ChatTurnContext ): Promise< ChatTurnResult >;
	listAgents?( context: ChatAgentDiscovery ): ChatAgentDefinition[];
	resolveAgent?( id: string, context: ChatAgentDiscovery ): ChatAgentDefinition | undefined;
	isAvailable?( member: ChatAgentDefinition, context: ChatAgentDiscovery ): boolean;
}

export function siteAgentSelection( member: ChatAgentDefinition, siteId: string | undefined ) {
	const config = member.config;
	if (
		member.runtime !== 'site' ||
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

export function hasTurnInput( entries: readonly SessionEntry[], inReplyTo: string ) {
	return entries.some(
		( entry ) =>
			entry.type === 'message' && messageAttribution( entry.message ).inReplyTo === inReplyTo
	);
}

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
		typeof member.runtime === 'string' &&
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

export function siteChatAgent( data: {
	siteId: string;
	agentId?: string;
	name?: string;
	avatar?: string;
	model?: string;
} ): ChatAgent {
	const { siteId, model } = data;
	const agentId = data.agentId || 'site-agent';
	return {
		id: `agent:site:${ siteId }:${ agentId }`,
		kind: 'agent',
		name: data.name || 'Site agent',
		avatar: data.avatar,
		runtime: 'site',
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
			return [ CHAT_PERSON, siteChatAgent( entry.data ) ];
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
