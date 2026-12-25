import type { AgentMessage } from '@earendil-works/pi-agent-core';

export function formatCallNotes( notes: string[] ): string {
	return `<studio-notes>\n${ notes
		.map( ( note ) => `- ${ note }` )
		.join( '\n' ) }\n</studio-notes>`;
}

/** Enrich the model's copy, without moving notes to an unrelated tool result. */
export class CallNotes {
	private readonly notes = new Map< string, string[] >();

	set( callId: string, notes: string[] ): void {
		if ( notes.length ) {
			this.notes.set( callId, notes );
		}
	}

	place( messages: AgentMessage[] ): AgentMessage[] {
		return messages.map( ( message ) => {
			const notes = message.role === 'toolResult' && this.notes.get( message.toolCallId );
			return notes && message.role === 'toolResult'
				? {
						...message,
						content: [ ...message.content, { type: 'text', text: formatCallNotes( notes ) } ],
				  }
				: message;
		} );
	}
}
