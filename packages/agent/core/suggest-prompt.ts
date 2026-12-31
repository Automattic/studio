import { contentText, normalizeContext } from '@earendil-works/pi-ai';
import { createConnectionStream } from './models';
import type { AgentMessage, StreamFn } from '@earendil-works/pi-agent-core';
import type { AiConnection } from '@studio/providers';

// The run that made the reply waits for the suggestion before it ends, and the next message
// waits for the run.
const TIMEOUT_MS = 4000;
const MAX_TOKENS = 200;
const MAX_WORDS = 14;
const MAX_LENGTH = 100;
const MESSAGES = 6;
const MESSAGE_LENGTH = 1500;

const SYSTEM_PROMPT = [
	'You read the end of a chat between a person and an AI agent that builds and manages their WordPress site in WordPress Studio. Predict the message the person sends next.',
	[
		'- Write it as the person would type it, in their language and their tone: an instruction or an answer to the agent, never a question to the person.',
		'- Prefer the next step the agent offered, or the one the work leads to, such as "Yes, do it", "Now the footer" or "Publish it".',
		'- 2 to 12 words on one line, with no quotes and no period at the end.',
		'- No thanks, praise or small talk.',
		'- When the next message isn’t clear from the chat, reply with nothing at all.',
	].join( '\n' ),
	'Reply with the message alone.',
].join( '\n\n' );

// What the model says in its own voice, or in place of a suggestion.
const NOT_A_SUGGESTION =
	/^(nothing|none|n\/a|no suggestion|\(|\[|i['’]ll\b|i will\b|let me\b|here['’]s\b|here is\b|sure\b|the (user|person)\b)/i;

/** What the user and the agent wrote in a turn, from the messages the agent ends it with. */
export function readTurnChat(
	messages: ReadonlyArray< AgentMessage >,
	agent: string
): { name: string; text: string }[] {
	return messages.flatMap( ( message ) => {
		if ( ! ( 'role' in message ) || ( message.role !== 'user' && message.role !== 'assistant' ) ) {
			return [];
		}
		const text =
			typeof message.content === 'string'
				? message.content
				: message.content
						.flatMap( ( block ) => ( block.type === 'text' ? [ block.text ] : [] ) )
						.join( '\n\n' );
		return text.trim()
			? [ { name: message.role === 'user' ? 'User' : agent, text: text.trim() } ]
			: [];
	} );
}

/** A model's answer as a message the composer can offer, if it is one. */
export function cleanSuggestion( answer: string ): string | undefined {
	const text = answer
		.trim()
		.replace( /^["'“‘`]+|["'”’`]+$/g, '' )
		.replace( /\.$/, '' )
		.trim();
	if (
		! text ||
		text.includes( '\n' ) ||
		text.length > MAX_LENGTH ||
		text.split( /\s+/ ).length > MAX_WORDS ||
		NOT_A_SUGGESTION.test( text )
	) {
		return undefined;
	}
	return text;
}

/**
 * The message the user most likely sends next, from the end of their chat, for the composer to
 * offer. Nothing when the model has none, takes too long or fails: a suggestion is never worth
 * an error.
 */
export async function suggestPrompt(
	ai: AiConnection,
	chat: { name: string; text: string }[],
	signal?: AbortSignal,
	stream: StreamFn = createConnectionStream( ai )
): Promise< string | undefined > {
	// An agent of its own answers as itself, not as the user.
	if ( ai.stream || ! chat.length ) {
		return undefined;
	}
	const text = chat
		.slice( -MESSAGES )
		.map( ( message ) => `[${ message.name }]: ${ message.text.slice( -MESSAGE_LENGTH ) }` )
		.join( '\n\n' );
	const timeout = AbortSignal.timeout( TIMEOUT_MS );
	try {
		const response = await (
			await stream(
				ai.model,
				normalizeContext( {
					systemPrompt: SYSTEM_PROMPT,
					messages: [
						{
							role: 'user',
							content: [
								{
									type: 'text',
									text: `<chat>\n${ text }\n</chat>\n\nWhat does the person send next?`,
								},
							],
							timestamp: Date.now(),
						},
					],
				} ),
				{
					apiKey: ai.apiKey,
					headers: ai.headers,
					signal: signal ? AbortSignal.any( [ signal, timeout ] ) : timeout,
					maxTokens: Math.min( MAX_TOKENS, ai.model.maxTokens ),
					cacheRetention: 'none',
				}
			)
		).result();
		return response.stopReason === 'stop'
			? cleanSuggestion( contentText( response.content, '' ) )
			: undefined;
	} catch {
		return undefined;
	}
}
