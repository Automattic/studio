import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { listSessionFilesRecursively, resolveSessionByIdOrPrefix } from './store';
import type { ChatQueue } from '@studio/agent/protocol/sessions/types';

// Next to the transcript, so deleting the chat deletes its queue.
const QUEUE_EXTENSION = '.queue.json';

export async function readChatQueues( rootDirectory: string ): Promise< ChatQueue[] > {
	const files = await listSessionFilesRecursively( rootDirectory, QUEUE_EXTENSION );
	const queues = await Promise.all(
		files.map( ( file ) =>
			readFile( file, 'utf8' )
				.then( ( text ): ChatQueue => JSON.parse( text ) )
				.catch( () => undefined )
		)
	);
	return queues.filter( ( queue ): queue is ChatQueue => !! queue );
}

export async function writeChatQueue(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	queue: Omit< ChatQueue, 'sessionId' >
): Promise< void > {
	const { id, filePath } = await resolveSessionByIdOrPrefix( rootDirectory, sessionIdOrPrefix );
	const queuePath = filePath.replace( /\.jsonl$/, QUEUE_EXTENSION );
	if ( ! queue.messages.length ) {
		await rm( queuePath, { force: true } );
		return;
	}
	// Moved into place, so quitting mid-write can't leave half a queue.
	await writeFile( `${ queuePath }.tmp`, JSON.stringify( { sessionId: id, ...queue } ) );
	await rename( `${ queuePath }.tmp`, queuePath );
}
