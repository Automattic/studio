import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { searchSessionMessages } from '../message-search';
import { appendModelChangeEntry, createAiSession, loadAiSession } from '../store';

let root: string;
beforeEach( async () => {
	root = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-pi-files-' ) );
} );
afterEach( async () => {
	await fs.rm( root, { recursive: true, force: true } );
} );

it( 'opens a Pi chat without building summaries for unrelated chats', async () => {
	const other = await createAiSession( root );
	const session = SessionManager.create( root, root );
	session.appendMessage( { role: 'user', content: 'Hello', timestamp: Date.now() } );

	const loaded = await loadAiSession( root, session.getSessionId() );
	expect( loaded.summary.filePath ).toBe( session.getSessionFile() );
	expect( await fs.readdir( path.dirname( other.filePath ) ) ).toEqual( [
		path.basename( other.filePath ),
	] );
} );

it( 'falls back to the real header when the Pi filename belongs to another chat', async () => {
	const other = await createAiSession( root );
	const chat = await createAiSession( root );
	const wrong = path.join( root, `2026-03-11T15-04-01-003Z_${ chat.id }.jsonl` );
	const renamed = path.join( root, 'renamed.jsonl' );
	await fs.rename( other.filePath, wrong );
	await fs.rename( chat.filePath, renamed );
	const original = await fs.readFile( wrong );
	const prompt = {
		type: 'custom',
		customType: 'studio.user_prompt',
		data: { source: 'prompt', text: 'Use a chevron' },
	};
	await fs.appendFile( renamed, JSON.stringify( prompt ) + '\n' );
	expect( await searchSessionMessages( root, 'chevron', [ chat.id ] ) ).toEqual( [
		{ sessionId: chat.id, snippet: 'Use a chevron' },
	] );
	await appendModelChangeEntry( root, chat.id, '', 'next' );
	expect( await fs.readFile( wrong ) ).toEqual( original );
	const loaded = await loadAiSession( root, chat.id );
	expect( loaded.summary.filePath ).toBe( renamed );
	expect( loaded.entries.at( -1 ) ).toMatchObject( { type: 'model_change', modelId: 'next' } );
} );

it( 'checks all headers for an ambiguous prefix, including renamed files', async () => {
	const prefix = '2b954583';
	const first = `${ prefix }-b6b3-4a1b-998f-6725b16d1888`;
	const second = `${ prefix }-fb4c-4d8f-aef8-3491d735f7bf`;
	const header = ( id: string ) =>
		JSON.stringify( { type: 'session', id, timestamp: '2026-03-11T15:04:01.003Z' } ) + '\n';
	await fs.writeFile(
		path.join( root, `2026-03-11T15-04-01-003Z_${ first }.jsonl` ),
		header( first )
	);
	await fs.writeFile( path.join( root, 'renamed.jsonl' ), header( second ) );
	await expect( loadAiSession( root, prefix ) ).rejects.toThrow( 'ambiguous' );
} );

it( 'keeps the newest copy of a duplicated Pi chat first even if renamed', async () => {
	const chat = await createAiSession( root );
	const file = path.join( root, `2026-03-11T15-04-01-003Z_${ chat.id }.jsonl` );
	const copy = path.join( root, 'renamed.jsonl' );
	await fs.rename( chat.filePath, file );
	await fs.copyFile( file, copy );
	const next = { type: 'model_change', modelId: 'next', timestamp: '2099-01-01T00:00:00Z' };
	await fs.appendFile( copy, JSON.stringify( next ) + '\n' );
	expect( ( await loadAiSession( root, chat.id ) ).summary.filePath ).toBe( copy );
} );
