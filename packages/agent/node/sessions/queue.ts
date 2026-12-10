import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { listSessionFilesRecursively, resolveSessionByIdOrPrefix } from './store';
import type { ChatQueue } from '@studio/agent/protocol/sessions/types';

// A chat's queue sits next to its transcript, so deleting the chat sweeps it with the other
// sidecars.
const QUEUE_EXTENSION = '.queue.json';
const PAUSE_REASONS = new Set( [ 'user', 'stopped', 'error' ] );

function parseChatQueue( value: unknown ): ChatQueue | undefined {
	const queue = value as Partial< ChatQueue > | null;
	if ( typeof queue?.sessionId !== 'string' || ! Array.isArray( queue.messages ) ) return undefined;
	const messages = queue.messages.filter(
		( message ) => typeof message?.id === 'string' && typeof message.prompt === 'string'
	);
	if ( ! messages.length ) return undefined;
	return {
		sessionId: queue.sessionId,
		...( PAUSE_REASONS.has( queue.pauseReason ?? '' ) && { pauseReason: queue.pauseReason } ),
		messages,
	};
}

// Leaves out the queues that can't be read.
export async function readChatQueues( rootDirectory: string ): Promise< ChatQueue[] > {
	const files = await listSessionFilesRecursively( rootDirectory, QUEUE_EXTENSION );
	const queues = await Promise.all(
		files.map( async ( file ) => {
			try {
				return parseChatQueue( JSON.parse( await readFile( file, 'utf8' ) ) );
			} catch {
				return undefined;
			}
		} )
	);
	return queues.filter( ( queue ): queue is ChatQueue => !! queue );
}

// Replaces the chat's queue; an empty one removes it.
export async function writeChatQueue(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	{ pauseReason, messages }: Omit< ChatQueue, 'sessionId' >
): Promise< void > {
	const { id, filePath } = await resolveSessionByIdOrPrefix( rootDirectory, sessionIdOrPrefix );
	const queuePath = filePath.replace( /\.jsonl$/, QUEUE_EXTENSION );
	const queue = parseChatQueue( { sessionId: id, pauseReason, messages } );
	if ( ! queue ) {
		await rm( queuePath, { force: true } );
		return;
	}
	const temporaryPath = `${ queuePath }.${ randomUUID() }.tmp`;
	try {
		await writeFile( temporaryPath, JSON.stringify( queue ), { mode: 0o600 } );
		await rename( temporaryPath, queuePath );
	} catch ( error ) {
		await rm( temporaryPath, { force: true } ).catch( () => undefined );
		throw error;
	}
}
