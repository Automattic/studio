import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { listSessionFilesRecursively, withSessionWrite } from './store';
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
	await withSessionWrite( rootDirectory, sessionIdOrPrefix, 'queue', async ( { id, filePath } ) => {
		const queuePath = filePath.replace( /\.jsonl$/, QUEUE_EXTENSION );
		if ( ! queue.messages.length ) {
			await rm( queuePath, { force: true } );
			return;
		}
		// Separate processes can save the same queue at once.
		const temporaryPath = `${ queuePath }.${ randomUUID() }.tmp`;
		try {
			await writeFile( temporaryPath, JSON.stringify( { ...queue, sessionId: id } ) );
			await rename( temporaryPath, queuePath );
		} catch ( error ) {
			await rm( temporaryPath, { force: true } ).catch( () => undefined );
			throw error;
		}
	} );
}
