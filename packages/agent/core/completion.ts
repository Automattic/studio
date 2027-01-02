import { contentText, normalizeContext, retryAssistantCall } from '@earendil-works/pi-ai';
import { toBase64 } from './bytes';
import { createConnectionStream } from './models';
import { getFailureText } from '@studio/agent/protocol/errors';
import { DEFAULT_THINKING_LEVEL } from '@studio/agent/protocol/thinking';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import type { Message } from '@earendil-works/pi-ai';
import type { AiConnection } from '@studio/providers';

type CompletionContent =
	| { type: 'text'; text: string }
	| { type: 'image'; bytes: Uint8Array; mediaType: string };

export interface CompletionMessage {
	role: 'user' | 'assistant';
	content: string | CompletionContent[];
}

interface CompletionRequest {
	system: string[];
	messages: CompletionMessage[];
	signal?: AbortSignal;
}

interface CompletionResult {
	text: string;
	/** The answer reached the length limit, so its end is missing. */
	cutOff?: boolean;
	usage: { inputTokens: number; outputTokens: number };
}

/** One model call a tool makes on its own, outside the conversation. */
export type Completer = ( request: CompletionRequest ) => Promise< CompletionResult >;

// The WordPress.com proxy ends a call at 240 seconds; this many tokens fit in it.
const MAX_TOKENS = 20_000;
const RETRIES = { enabled: true, maxRetries: 3, baseDelayMs: 3000 };
const NO_USAGE = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** One-shot calls to the model a connection reaches, streamed as its chats are. */
export function createCompleter(
	ai: AiConnection,
	stream: StreamFn = createConnectionStream( ai )
): Completer {
	const { model, apiKey, headers } = ai;
	const toMessage = ( { role, content }: CompletionMessage ): Message => {
		const parts =
			typeof content === 'string' ? [ { type: 'text' as const, text: content } ] : content;
		const timestamp = Date.now();
		return role === 'user'
			? {
					role,
					timestamp,
					content: parts.map( ( part ) =>
						part.type === 'text'
							? part
							: { type: 'image', data: toBase64( part.bytes ), mimeType: part.mediaType }
					),
			  }
			: {
					role,
					timestamp,
					content: parts.filter( ( part ) => part.type === 'text' ),
					api: model.api,
					provider: model.provider,
					model: model.id,
					usage: NO_USAGE,
					stopReason: 'stop',
			  };
	};
	return async ( { system, messages, signal } ) => {
		const context = normalizeContext( {
			systemPrompt: system.join( '\n\n' ),
			messages: messages.map( toMessage ),
		} );
		const answer = await retryAssistantCall(
			async () =>
				(
					await stream( model, context, {
						apiKey,
						headers,
						signal,
						maxTokens: Math.min( MAX_TOKENS, model.maxTokens ),
						reasoning: DEFAULT_THINKING_LEVEL,
					} )
				).result(),
			RETRIES,
			signal
		);
		signal?.throwIfAborted();
		if ( answer.stopReason === 'error' || answer.stopReason === 'aborted' ) {
			throw new Error( getFailureText( answer ) || 'The model’s answer broke off.' );
		}
		const { input, cacheRead, cacheWrite, output } = answer.usage;
		return {
			text: contentText( answer.content, '' ),
			...( answer.stopReason === 'length' && { cutOff: true } ),
			usage: { inputTokens: input + cacheRead + cacheWrite, outputTokens: output },
		};
	};
}
