import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { listSessionFilesRecursively, withSessionWrite } from './store';
import type { ChatQueue } from '@studio/agent/protocol/sessions/types';

// Next to the transcript, so deleting the chat deletes its queue.
const QUEUE_EXTENSION = '.queue.json';

export async function readChatQueues( rootDirectory: string ): Promise< ChatQueue[] > {
	const files = await listSessionFilesRecursively( rootDirectory, QUEUE_EXTENSION );
	const queues = await Promise.all(
		files.map( ( file ) =>
			fs
				.readFile( file, 'utf8' )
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
	await withSessionWrite( rootDirectory, sessionIdOrPrefix, 'queue', async ( session ) => {
		const { id, filePath, recheck } = session;
		const queuePath = filePath.replace( /\.jsonl$/, QUEUE_EXTENSION );
		if ( ! queue.messages.length ) {
			await recheck();
			await fs.rm( queuePath, { force: true } );
			return;
		}
		// Long legacy names may leave only 15 bytes for the .queue.json.tmp suffix.
		const suffix = randomBytes( 7 ).toString( 'base64url' );
		const temporaryPath = filePath.replace( /\.jsonl$/, `.${ suffix }.tmp` );
		const contents = JSON.stringify( { ...queue, sessionId: id } );
		const staged = await fs.open( temporaryPath, 'wx' );
		try {
			await staged.writeFile( contents ).finally( () => staged.close() );
			await recheck();
			await fs.rename( temporaryPath, queuePath );
		} catch ( error ) {
			await fs.rm( temporaryPath, { force: true } ).catch( () => undefined );
			throw error;
		}
	} );
}
