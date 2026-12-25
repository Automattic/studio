import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAiSession } from '@studio/agent/node/sessions/store';
import { expect, it, vi } from 'vitest';
import { startLocalServer } from '../index';

it( 'omits model-only tool images from the chat view while keeping the full session', async () => {
	const root = await mkdtemp( path.join( os.tmpdir(), 'studio-chat-history-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', path.join( root, 'config' ) );
	const sessionsRoot = path.join( root, 'sessions' );
	const { id, filePath } = await createAiSession( sessionsRoot );
	const image = { type: 'image', mimeType: 'image/png', data: 'model-image' };
	const text = { type: 'text', text: 'Screenshot saved.' };
	const prompt = { type: 'message', id: 'prompt', message: { role: 'user', content: [ image ] } };
	const artifact = {
		type: 'custom',
		id: 'gallery',
		customType: 'studio.chat_artifact',
		data: {
			version: 1,
			id: 'shot',
			widgets: [
				{ type: 'media', widgetProps: { mediaKind: 'image', url: 'data:image/png;base64,eA==' } },
			],
		},
	};
	const tool = {
		type: 'message',
		id: 'result',
		message: {
			role: 'toolResult',
			toolName: 'take_screenshot',
			toolCallId: 'capture',
			content: [ image, text, image ],
			details: { path: 'header.png' },
		},
	};
	const entries = [ prompt, tool, artifact ];
	await appendFile(
		filePath,
		entries.map( ( entry ) => JSON.stringify( entry ) + '\n' ).join( '' )
	);
	const server = await startLocalServer( {
		cliBinary: path.join( root, 'unused-cli.mjs' ),
		sessionsRoot,
		sitesRoot: path.join( root, 'sites' ),
		port: 0,
	} );
	try {
		const url = `${ server.url }/api/sessions/${ id }`;
		const chat = await ( await fetch( url + '?view=chat' ) ).json();
		expect( chat.entries.slice( 1 ) ).toEqual( [
			prompt,
			{ ...tool, message: { ...tool.message, content: [ text ] } },
			artifact,
		] );
		const full = await ( await fetch( url ) ).json();
		expect( full.entries.slice( 1 ) ).toEqual( entries );
		expect( full.summary ).toEqual( chat.summary );
	} finally {
		await server.close();
		vi.unstubAllEnvs();
		await rm( root, { recursive: true, force: true } );
	}
} );
