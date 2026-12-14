import { conversationAccess, getMessages, listSessions, OutdatedSiteError } from './conversations';
import type { Session, Site } from './conversations';

export type ChatRow = {
	session: Session;
	contextId: string;
	title: string;
	lastActivity: string;
};

export function chatTitle( prompt: string ) {
	return prompt.trim().replace( /\s+/g, ' ' ).slice( 0, 100 ).trim();
}

export function chatIndexFor( site: Site ) {
	return {
		async list( signal?: AbortSignal ): Promise< ChatRow[] > {
			const access = await conversationAccess( site, signal );
			const sessions = await listSessions( access );
			const rows = sessions.map( ( session ) => ( {
				session,
				contextId:
					( 'provider' in site && session.metadata?.runtime_conversation ) || session.session_id,
				title: session.title?.trim() || session.metadata?.title?.trim() || '',
				lastActivity: session.last_activity_at,
			} ) );
			const missing = rows.filter( ( { session, title } ) => ! title && session.message_count > 0 );
			await Promise.all(
				Array.from( { length: Math.min( missing.length, 4 ) }, async () => {
					while ( ! signal?.aborted && missing.length ) {
						const row = missing.shift()!;
						try {
							const [ first ] = await getMessages( access, row.session.session_id, 0, 1 );
							if ( first ) row.title = chatTitle( first.content );
						} catch ( error ) {
							if ( error instanceof OutdatedSiteError ) {
								missing.length = 0;
								return;
							}
						}
					}
				} )
			);
			return rows;
		},
	};
}
