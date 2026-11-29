import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchSessionMessages } from '../message-search';

let root: string;

beforeEach( async () => {
	root = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-message-search-' ) );
} );

afterEach( async () => {
	vi.restoreAllMocks();
	await fs.rm( root, { recursive: true, force: true } );
} );

async function writeSession( filename: string, id: string, text: string ) {
	const file = path.join( root, filename );
	const header = { type: 'session', id, version: 3, timestamp: '2026-01-01T00:00:00Z' };
	const prompt = {
		type: 'custom',
		customType: 'studio.user_prompt',
		id: 'one',
		data: { source: 'prompt', text },
	};
	await fs.writeFile( file, `${ JSON.stringify( header ) }\n${ JSON.stringify( prompt ) }\n` );
	return file;
}

describe( 'searching session files', () => {
	it( 'reflects rewrites, appends, and deletions', async () => {
		const id = crypto.randomUUID();
		const file = await writeSession( `2026-01-01-${ id }.jsonl`, id, 'Use indigo' );
		expect( await searchSessionMessages( root, 'indigo', [ id ] ) ).toHaveLength( 1 );

		await writeSession( path.basename( file ), id, 'Use violet' );
		expect( await searchSessionMessages( root, 'violet', [ id ] ) ).toHaveLength( 1 );
		expect( await searchSessionMessages( root, 'indigo', [ id ] ) ).toEqual( [] );

		await fs.appendFile(
			file,
			`${ JSON.stringify( {
				type: 'custom',
				customType: 'studio.user_prompt',
				id: 'two',
				data: { source: 'prompt', text: 'Use coral' },
			} ) }\n`
		);
		expect( await searchSessionMessages( root, 'coral', [ id ] ) ).toEqual( [
			{ sessionId: id, snippet: 'Use coral' },
		] );

		await fs.unlink( file );
		expect( await searchSessionMessages( root, 'indigo', [ id ] ) ).toEqual( [] );
	} );

	it( 'migrates a legacy session before searching it', async () => {
		const id = crypto.randomUUID();
		const file = path.join( root, 'older-session.jsonl' );
		const events = [
			{ type: 'session.started', sessionId: id, version: 1, timestamp: '2026-01-01T00:00:00Z' },
			{ type: 'user.message', source: 'prompt', text: 'Use a wool texture' },
		];
		await fs.writeFile(
			file,
			`${ events.map( ( event ) => JSON.stringify( event ) ).join( '\n' ) }\n`
		);
		expect( await searchSessionMessages( root, 'wool', [ id ] ) ).toEqual( [
			expect.objectContaining( { sessionId: id, snippet: 'Use a wool texture' } ),
		] );
		expect( JSON.parse( ( await fs.readFile( file, 'utf8' ) ).split( '\n' )[ 0 ] ) ).toMatchObject(
			{
				type: 'session',
				id,
			}
		);
	} );

	it( 'finds a session whose filename does not contain its ID', async () => {
		const id = crypto.randomUUID();
		await writeSession( 'older-session.jsonl', id, 'A saved conversation' );
		expect( await searchSessionMessages( root, 'saved', [ id ] ) ).toEqual( [
			{ sessionId: id, snippet: 'A saved conversation' },
		] );
	} );

	it( 'keeps visible text and legacy question answers while streaming media entries', async () => {
		const id = crypto.randomUUID();
		const file = await writeSession( `${ id }.jsonl`, id, 'Try terracotta' );
		const image = { type: 'image', mimeType: 'image/png', data: 'hidden-payload'.repeat( 5000 ) };
		const entries = [
			{ type: 'message', message: { role: 'user', content: [ image ] } },
			{
				type: 'message',
				message: {
					role: 'assistant',
					content: [
						{ type: 'thinking', thinking: 'hidden reasoning' },
						{ type: 'text', text: 'Edit `theme__draft.css`' },
						{ type: 'toolCall', name: 'screenshot', arguments: { image } },
					],
				},
			},
			{
				type: 'custom',
				customType: 'studio.agent_question',
				data: {
					question: 'Which color?',
					options: [ { label: 'Lavender', image: image.data } ],
				},
			},
			{ type: 'message', message: { role: 'toolResult', content: [ image ], details: { image } } },
			{ type: 'custom', customType: 'studio.chat_artifact', data: { image } },
			{
				type: 'custom',
				customType: 'studio.user_prompt',
				data: {
					source: 'ask_user',
					text: 'Lavender',
				},
			},
			{ type: 'custom', customType: 'studio.turn_closed', data: { status: 'success' } },
			{
				type: 'custom',
				customType: 'studio.user_prompt',
				data: {
					source: 'prompt',
					text: '1 annotation submitted',
					visualAnnotations: [ { comment: 'Add terracotta texture' } ],
					attachments: [
						{ kind: 'image', name: 'texture__draft.png', previewDataUrl: image.data },
					],
				},
			},
		];
		await fs.appendFile(
			file,
			entries.map( ( entry ) => JSON.stringify( entry ) ).join( '\n' ) + '\n'
		);
		for ( const [ query, snippet ] of [
			[ 'theme__draft.css', 'Edit theme__draft.css' ],
			[ 'lavender', 'Which color? Lavender' ],
			[ 'terracotta', 'Add terracotta texture texture__draft.png' ],
		] ) {
			expect( await searchSessionMessages( root, query, [ id ] ) ).toEqual( [
				{ sessionId: id, snippet },
			] );
		}
		expect( await searchSessionMessages( root, 'hidden', [ id ] ) ).toEqual( [] );
		expect( await fs.readFile( file, 'utf8' ) ).toContain( image.data );
	} );

	it( 'does not start a search that was already cancelled', async () => {
		const controller = new AbortController();
		controller.abort();
		const readDir = vi.spyOn( fs, 'readdir' );
		await expect(
			searchSessionMessages( root, 'hello', [ crypto.randomUUID() ], controller.signal )
		).rejects.toMatchObject( { name: 'AbortError' } );
		expect( readDir ).not.toHaveBeenCalled();
	} );
} );
