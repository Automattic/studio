import { contentText, normalizeContext } from '@earendil-works/pi-ai';
import { createConnectionStream } from './models';
import { buildJudgePrompt, type SiteBot } from './system-prompt';
import type { AiConnection } from '@studio/providers';

const TIMEOUT_MS = 30_000;

/**
 * Whether a bot should answer the latest message of a chat, by its rule. It answers when the model
 * can't say, so a message isn't left without a reply over it.
 */
export async function judgeMessage(
	ai: AiConnection,
	bot: SiteBot,
	rule: string,
	chat: { name: string; text: string }[],
	signal: AbortSignal
): Promise< boolean > {
	const text = chat.map( ( message ) => `[${ message.name }]: ${ message.text }` ).join( '\n\n' );
	const stream = ( ai.stream ?? createConnectionStream( ai ) )(
		ai.model,
		normalizeContext( {
			systemPrompt: buildJudgePrompt( bot, rule ),
			messages: [
				{
					role: 'user',
					content: [ { type: 'text', text: `<chat>\n${ text }\n</chat>\n\nDo you answer?` } ],
					timestamp: Date.now(),
				},
			],
		} ),
		{
			apiKey: ai.apiKey,
			headers: ai.headers,
			signal: AbortSignal.any( [ signal, AbortSignal.timeout( TIMEOUT_MS ) ] ),
			cacheRetention: 'none',
		}
	);
	const response = await stream.result();
	return ! /^\W*no\b/i.test( contentText( response.content ) );
}
