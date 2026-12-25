import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readChatQueues, writeChatQueue } from '../queue';
import {
	appendModelChangeEntry,
	appendStudioEntry,
	createAiSession,
	readPiFileEntries,
} from '../store';

let root: string;
const queue = { messages: [ { id: 'next', prompt: 'Try again', images: [] } ] };

beforeEach( async () => {
	root = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-write-session-' ) );
} );

afterEach( async () => {
	vi.restoreAllMocks();
	await fs.rm( root, { recursive: true, force: true } );
} );

it( 'appends to a chat and saves its queue by prefix without parsing old screenshots', async () => {
	const { filePath, id } = await createAiSession( root );
	const prefix = id.slice( 0, 8 );
	const large = JSON.stringify( { id: 'old', data: 'A'.repeat( 512 * 1024 ) } );
	await fs.appendFile( filePath, large + '\r\n{"id":"last"}\r\n' );

	const parse = vi.spyOn( JSON, 'parse' );
	await writeChatQueue( root, prefix, queue );
	await appendModelChangeEntry( root, prefix, 'provider', 'model' );
	await appendStudioEntry( root, id, 'studio.session_context', {
		model: 'model',
		thinking: 'high',
	} );
	expect( parse ).not.toHaveBeenCalledWith( large );
	parse.mockRestore();

	expect( await readChatQueues( root ) ).toEqual( [ { ...queue, sessionId: id } ] );
	const entries = await readPiFileEntries( filePath );
	const model = entries.at( -2 );
	expect( model ).toMatchObject( { type: 'model_change', parentId: 'last' } );
	expect( entries.at( -1 ) ).toMatchObject( { type: 'custom', parentId: model?.id } );
} );

it.each( [
	[ 'a header only', '', undefined ],
	[ 'no final newline', '{"id":"last"}', 'last' ],
	[ 'a partial final line', '{"id":"last"}\n{"id":"cut', 'last' ],
	[ 'empty and invalid ids', '{"id":"last"}\r{"id":100}\r{"id":""}\n  \n', 'last' ],
	[ 'a byte order mark and spaces', '\uFEFF{"id":"last"} \n', 'last' ],
	[
		'an oversized entry',
		JSON.stringify( { id: 'huge', text: '🍀'.repeat( 100_000 ) } ) + '\n',
		'huge',
	],
	[
		'an oversized interrupted write',
		'{"id":"last"}\n{"id":"cut","text":"' + 'a'.repeat( 100_000 ),
		'last',
	],
	[
		'a tail starting inside a damaged line',
		'{"id":"last"}\ninvalid' + '{"id":"partial"}'.padEnd( 16 * 1024 ),
		'last',
	],
] )( 'keeps the last valid parent with %s', async ( _, suffix, parentId ) => {
	const { filePath, id } = await createAiSession( root );
	await fs.appendFile( filePath, suffix );
	await appendModelChangeEntry( root, id, 'provider', 'model' );
	expect( ( await readPiFileEntries( filePath ) ).at( -1 ) ).toMatchObject( {
		type: 'model_change',
		parentId: parentId ?? id,
	} );
} );

it( 'rejects a mismatched header before writing either file', async () => {
	const { filePath, id } = await createAiSession( root );
	const original = await fs.readFile( filePath, 'utf8' );
	const mismatched = original.replace( id, 'different-chat' );
	await fs.writeFile( filePath, mismatched );
	await expect( writeChatQueue( root, id, queue ) ).rejects.toThrow( 'not found' );
	await expect( appendModelChangeEntry( root, id, '', 'model' ) ).rejects.toThrow( 'not found' );
	expect( await fs.readFile( filePath, 'utf8' ) ).toBe( mismatched );
	expect( await readChatQueues( root ) ).toEqual( [] );
} );

it( 'rejects ambiguous prefixes and prefers an exact id', async () => {
	for ( const id of [ 'chat', 'chat-two' ] ) {
		await fs.writeFile(
			path.join( root, id + '.jsonl' ),
			JSON.stringify( { type: 'session', timestamp: '2026-01-01T00:00:00.000Z', id } ) + '\n'
		);
	}
	await expect( writeChatQueue( root, 'cha', queue ) ).rejects.toThrow( 'ambiguous' );
	await expect( appendModelChangeEntry( root, 'cha', '', 'model' ) ).rejects.toThrow( 'ambiguous' );
	await writeChatQueue( root, 'chat', queue );
	expect( await readChatQueues( root ) ).toEqual( [ { ...queue, sessionId: 'chat' } ] );
} );

it( 'migrates and writes a legacy chat whose filename does not match its id', async () => {
	const filePath = path.join( root, 'renamed.jsonl' );
	await fs.writeFile(
		filePath,
		JSON.stringify( {
			type: 'session.started',
			timestamp: '2026-01-01T00:00:00.000Z',
			sessionId: 'old-chat',
		} ) + '\n'
	);
	await appendModelChangeEntry( root, 'old-chat', 'provider', 'model' );
	expect( await readPiFileEntries( filePath ) ).toMatchObject( [
		{ type: 'session', id: 'old-chat' },
		{ type: 'model_change', parentId: 'old-chat' },
	] );
} );
