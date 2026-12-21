import { messageAttribution } from '@studio/agent/protocol/sessions/chat-members';
import type { TranscriptContext } from '@earendil-works/pi-ai';

export function attributeTranscript( context: TranscriptContext ): TranscriptContext {
	return {
		...context,
		messages: context.messages.map( ( message ) => {
			if ( message.role !== 'assistant' && message.role !== 'user' ) return message;
			const { author } = messageAttribution( message );
			if ( ! author ) return message;
			const prefix = `[${ author.name ?? author.id }]: `;
			if ( message.role === 'user' && typeof message.content === 'string' ) {
				return { ...message, content: prefix + message.content };
			}
			if ( typeof message.content === 'string' ) return message;
			const first = message.content.findIndex( ( part ) => part.type === 'text' );
			return {
				...message,
				content: message.content.map( ( part, index ) =>
					index === first && part.type === 'text' ? { ...part, text: prefix + part.text } : part
				),
			} as typeof message;
		} ),
	};
}
