import type { LoadedAiSession } from './types';

// Tool images are for the model. The transcript shows tool text and separate gallery artifacts.
export function sessionForDisplay( session: LoadedAiSession ): LoadedAiSession {
	const entries = session.entries.map( ( entry ) => {
		if ( entry.type !== 'message' || entry.message?.role !== 'toolResult' ) return entry;

		const { message } = entry;
		if ( ! Array.isArray( message.content ) ) return entry;
		const content = message.content.filter( ( block ) => block?.type !== 'image' );
		if ( content.length === message.content.length ) return entry;

		return { ...entry, message: { ...message, content } };
	} );
	return { ...session, entries };
}
