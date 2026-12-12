import AsyncStorage from '@react-native-async-storage/async-storage';
import { z } from 'zod';
import type { SelfHostedSite } from './agent-card';
import { getMessages, listSessions, OutdatedSiteError, type Session } from './conversations';
import { getCredentials } from './storage';
import type { WpcomSite } from './wpcom-sites';

const chatEntry = z.object( {
	contextId: z.string().min( 1 ),
	title: z.string(),
	lastActivity: z.string(),
} );
export type ChatEntry = z.infer< typeof chatEntry >;
export type ChatRow = ChatEntry & { session?: Session };
export type Site = WpcomSite | SelfHostedSite;

export interface ChatIndex {
	list( signal?: AbortSignal ): Promise< ChatRow[] >;
	recordActivity?( contextId: string, firstPrompt: string ): Promise< void >;
}

export function chatTitle( prompt: string ) {
	return prompt.trim().replace( /\s+/g, ' ' ).slice( 0, 100 ).trim();
}

// Serialize read-modify-write operations, including when a new thread is opened while
// the previous thread's index write is still pending.
let writes = Promise.resolve();

function localIndex( site: WpcomSite ): ChatIndex {
	const key = `studio-agents.wpcom-chats.${ site.accountId }.${ site.id }`;
	async function read(): Promise< ChatEntry[] > {
		const saved = await AsyncStorage.getItem( key );
		return saved ? z.array( chatEntry ).parse( JSON.parse( saved ) ) : [];
	}
	return {
		async list() {
			await writes;
			return ( await read() ).sort( ( a, b ) => b.lastActivity.localeCompare( a.lastActivity ) );
		},
		recordActivity( contextId, firstPrompt ) {
			const lastActivity = new Date().toISOString();
			const write = writes.then( async () => {
				const rows = await read();
				const title =
					rows.find( ( row ) => row.contextId === contextId )?.title ?? chatTitle( firstPrompt );
				await AsyncStorage.setItem(
					key,
					JSON.stringify( [
						{ contextId, title, lastActivity },
						...rows.filter( ( row ) => row.contextId !== contextId ),
					] )
				);
			} );
			writes = write.catch( () => {} );
			return write;
		},
	};
}

function serverIndex( site: SelfHostedSite ): ChatIndex {
	return {
		async list( signal ) {
			const access = {
				origin: site.origin,
				credentials: await getCredentials( site.origin ),
				signal,
			};
			const sessions = await listSessions( access );
			const rows = sessions.map( ( session ) => ( {
				session,
				contextId: session.session_id,
				title: session.title?.trim() || session.metadata?.title?.trim() || '',
				lastActivity: session.last_activity_at,
			} ) );
			const missing = rows.filter( ( { session, title } ) => ! title && session.message_count > 0 );
			await Promise.all(
				Array.from( { length: Math.min( missing.length, 4 ) }, async () => {
					while ( ! signal?.aborted && missing.length ) {
						const row = missing.shift()!;
						try {
							const [ first ] = await getMessages( access, row.contextId, 0, 1 );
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

export function chatIndexFor( site: Site ): ChatIndex {
	return 'provider' in site ? localIndex( site ) : serverIndex( site );
}
