import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchSessionMessages } from '../message-search';
import * as store from '../store';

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
	} );

	it( 'skips only previous misses when extending the query and checks hits again', async () => {
		const match = crypto.randomUUID();
		const miss = crypto.randomUUID();
		await writeSession( `${ match }.jsonl`, match, 'Blueberry pie' );
		const file = await writeSession( `${ miss }.jsonl`, miss, 'Apple pie' );
		const ids = [ match, miss ];
		const read = vi.spyOn( store, 'streamPiFileEntries' );

		expect( await searchSessionMessages( root, 'BLUE', ids ) ).toHaveLength( 1 );
		expect( await searchSessionMessages( root, 'blueberry', ids ) ).toEqual( [
			{ sessionId: match, snippet: 'Blueberry pie' },
		] );
		expect( read ).toHaveBeenCalledTimes( 3 );

		const next = {
			type: 'custom',
			customType: 'studio.user_prompt',
			data: { source: 'prompt', text: 'Blueberry tart' },
		};
		await fs.appendFile( file, JSON.stringify( next ) + '\n' );
		expect( await searchSessionMessages( root, 'blueberry tart', ids ) ).toEqual( [
			{ sessionId: miss, snippet: 'Blueberry tart' },
		] );
		expect( await searchSessionMessages( root, 'blueberry', ids ) ).toHaveLength( 2 );
		expect( await searchSessionMessages( root, 'apple tart', ids ) ).toEqual( [] );
	} );

	it( 'starts fresh after changing the query or clearing the scope', async () => {
		const id = crypto.randomUUID();
		await writeSession( `${ id }.jsonl`, id, 'First blue' );
		const read = vi.spyOn( store, 'streamPiFileEntries' );
		expect( await searchSessionMessages( root, 'red', [ id ] ) ).toEqual( [] );
		expect( await searchSessionMessages( root, 'red', [ id ] ) ).toEqual( [] );
		expect( read ).toHaveBeenCalledTimes( 1 );
		expect( await searchSessionMessages( root, 'red', [] ) ).toEqual( [] );
		expect( await searchSessionMessages( root, 'red', [ id ] ) ).toEqual( [] );
		expect( read ).toHaveBeenCalledTimes( 2 );
		expect( await searchSessionMessages( root, 'blue', [ id ] ) ).toHaveLength( 1 );
	} );

	it( 'does not extend the cache lifetime as the query grows', async () => {
		const id = crypto.randomUUID();
		await writeSession( `${ id }.jsonl`, id, 'First blue' );
		const read = vi.spyOn( store, 'streamPiFileEntries' );
		const clock = vi.spyOn( performance, 'now' ).mockReturnValue( 0 );

		await searchSessionMessages( root, 're', [ id ] );
		clock.mockReturnValue( 4000 );
		await searchSessionMessages( root, 'red', [ id ] );
		expect( read ).toHaveBeenCalledTimes( 1 );
		clock.mockReturnValue( 5001 );
		await searchSessionMessages( root, 'reddish', [ id ] );
		expect( read ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'discards misses from a search superseded while reading', async () => {
		const id = crypto.randomUUID();
		await writeSession( `${ id }.jsonl`, id, 'First blue' );
		const stream = store.streamPiFileEntries;
		const read = vi.spyOn( store, 'streamPiFileEntries' ).mockImplementationOnce( async function* (
			...args
		) {
			yield* stream( ...args );
			await searchSessionMessages( root, 'red', [] );
		} );
		await searchSessionMessages( root, 'red', [ id ] );
		await searchSessionMessages( root, 'reddish', [ id ] );
		expect( read ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'rechecks replaced, ineligible and deleted chats', async () => {
		const id = crypto.randomUUID();
		const other = crypto.randomUUID();
		const file = await writeSession( `${ id }.jsonl`, id, 'First blue' );
		await writeSession( `${ other }.jsonl`, other, 'Other' );
		expect( await searchSessionMessages( root, 'pink', [ id, other ] ) ).toEqual( [] );

		const replacement = await writeSession( 'new.tmp', id, 'Fresh pink' );
		await fs.rename( replacement, file );
		expect( await searchSessionMessages( root, 'pink', [ id ] ) ).toHaveLength( 1 );
		expect( await searchSessionMessages( root, 'pink', [ other ] ) ).toEqual( [] );
		await writeSession( `${ id }.jsonl`, other, 'Wrong chat' );
		expect( await searchSessionMessages( root, 'wrong', [ id ] ) ).toEqual( [] );
		await fs.rm( file );
		expect( await searchSessionMessages( root, 'pink', [ id ] ) ).toEqual( [] );
	} );

	it( 'rechecks a transcript changed while reading', async () => {
		const id = crypto.randomUUID();
		const file = await writeSession( `${ id }.jsonl`, id, 'First blue' );
		const stream = store.streamPiFileEntries;
		vi.spyOn( store, 'streamPiFileEntries' ).mockImplementationOnce( async function* ( ...args ) {
			yield* stream( ...args );
			const next = {
				type: 'custom',
				customType: 'studio.user_prompt',
				data: { source: 'prompt', text: 'Added green' },
			};
			await fs.appendFile( file, JSON.stringify( next ) + '\n' );
		} );
		expect( await searchSessionMessages( root, 'green', [ id ] ) ).toEqual( [] );
		expect( await searchSessionMessages( root, 'green', [ id ] ) ).toHaveLength( 1 );
		expect( await searchSessionMessages( root, 'blue', [ id ] ) ).toHaveLength( 1 );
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
