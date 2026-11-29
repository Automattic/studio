import { stripMediaWidgetPayloadLines } from './chat-artifacts';
import { isStudioCustomEntryOfType } from './sessions/entry-types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface ReplyReference {
	sessionId: string;
	entryId: string;
	excerpt: string;
}

export function formatReplyPrompt( prompt: string, reply?: ReplyReference ): string {
	return reply
		? `Replying to this earlier message:\n> ${ reply.excerpt.replace(
				/\n/g,
				'\n> '
		  ) }\n\n${ prompt }`
		: prompt;
}

export function validateReplyReference( value: unknown ): ReplyReference | undefined {
	if ( value === undefined ) return;
	if ( ! value || typeof value !== 'object' ) throw new Error( 'Invalid reply reference.' );
	const reply = value as Partial< ReplyReference >;
	if (
		typeof reply.sessionId !== 'string' ||
		! reply.sessionId ||
		reply.sessionId.length > 512 ||
		typeof reply.entryId !== 'string' ||
		! reply.entryId ||
		reply.entryId.length > 512 ||
		typeof reply.excerpt !== 'string' ||
		! reply.excerpt.trim() ||
		reply.excerpt.length > 4000
	)
		throw new Error( 'Invalid reply reference.' );
	return { sessionId: reply.sessionId, entryId: reply.entryId, excerpt: reply.excerpt };
}

function stripCodeFences( text: string ): string {
	const parts: string[] = [];
	let cursor = 0;
	while ( cursor < text.length ) {
		const start = text.indexOf( '```', cursor );
		if ( start === -1 ) break;
		const lineEnd = text.indexOf( '\n', start + 3 );
		if ( lineEnd === -1 ) break;
		const end = text.indexOf( '```', lineEnd + 1 );
		if ( end === -1 ) break;
		parts.push( text.slice( cursor, start ), text.slice( lineEnd + 1, end ) );
		cursor = end + 3;
	}
	parts.push( text.slice( cursor ) );
	return parts.join( '' );
}

function stripLinkDestinations( text: string ): string {
	const parts: string[] = [];
	let cursor = 0;
	let scan = 0;
	while ( scan < text.length ) {
		const start = text.indexOf( '[', scan );
		if ( start === -1 ) break;
		const labelEnd = text.indexOf( ']', start + 1 );
		if ( labelEnd === -1 ) break;
		if ( text[ labelEnd + 1 ] !== '(' ) {
			scan = labelEnd + 1;
			continue;
		}
		const end = text.indexOf( ')', labelEnd + 2 );
		if ( end === -1 ) break;
		const imageStart = start > cursor && text[ start - 1 ] === '!' ? start - 1 : start;
		parts.push( text.slice( cursor, imageStart ), text.slice( start + 1, labelEnd ) );
		cursor = end + 1;
		scan = cursor;
	}
	parts.push( text.slice( cursor ) );
	return parts.join( '' );
}

export function getMessagePreview( text: string ): string {
	return stripLinkDestinations( stripCodeFences( text ) )
		.replace( /^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, '' )
		.replace( /(?:`{1,2}|\*\*|__|~~)/g, '' )
		.replace( /(^|\s)\*([^*\n]+)\*(?=\s|[.,!?]|$)/g, '$1$2' )
		.replace( /\s+/g, ' ' )
		.trim();
}

export function getReplyMessages( entries: SessionEntry[] ) {
	return entries.flatMap< { entryId: string; text: string; role: 'user' | 'assistant' } >(
		( entry ) => {
			if (
				isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) &&
				( entry.data?.source === 'prompt' || entry.data?.source === 'steer' )
			) {
				const text = [
					entry.data.text,
					...( entry.data.visualAnnotations?.map( ( note ) => note.comment ) ?? [] ),
					...( entry.data.attachments?.map( ( file ) => file.name ) ?? [] ),
				]
					.filter( Boolean )
					.join( '\n' );
				return text ? [ { entryId: entry.data.inputId ?? entry.id, text, role: 'user' } ] : [];
			}
			if ( entry.type === 'message' && entry.message.role === 'assistant' ) {
				const text = stripMediaWidgetPayloadLines(
					entry.message.content
						.filter( ( block ) => block.type === 'text' )
						.map( ( block ) => ( 'text' in block ? block.text : '' ) )
						.join( '\n' )
				).trim();
				return text ? [ { entryId: entry.id, text, role: 'assistant' } ] : [];
			}
			return [];
		}
	);
}
