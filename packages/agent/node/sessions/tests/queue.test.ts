import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, expect, it } from 'vitest';
import { readChatQueues, writeChatQueue } from '../queue';
import { createAiSession, deleteAiSession } from '@studio/agent/node/sessions/store';

let rootDirectory: string | undefined;

afterEach( async () => {
	if ( rootDirectory ) await fs.rm( rootDirectory, { recursive: true, force: true } );
	rootDirectory = undefined;
} );

it( 'keeps a chat’s queue until it is emptied or the chat is deleted', async () => {
	rootDirectory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-chat-queue-' ) );
	const kept = await createAiSession( rootDirectory );
	const deleted = await createAiSession( rootDirectory );
	const message = { id: 'turn-1', prompt: 'Add a footer', images: [] };

	await writeChatQueue( rootDirectory, kept.id, { pauseReason: 'error', messages: [ message ] } );
	await writeChatQueue( rootDirectory, deleted.id, { messages: [ message ] } );
	expect( await readChatQueues( rootDirectory ) ).toEqual(
		expect.arrayContaining( [
			{ sessionId: kept.id, pauseReason: 'error', messages: [ message ] },
			{ sessionId: deleted.id, messages: [ message ] },
		] )
	);

	await deleteAiSession( rootDirectory, deleted.id );
	await writeChatQueue( rootDirectory, kept.id, { messages: [] } );
	expect( await readChatQueues( rootDirectory ) ).toEqual( [] );
} );
