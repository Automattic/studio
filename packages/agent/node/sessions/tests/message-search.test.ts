import crypto from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchSessionMessages } from '../message-search';
import * as sessionStore from '../store';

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
	it( 'reads a session once, reuses it, and notices new messages', async () => {
		const id = crypto.randomUUID();
		const file = await writeSession( `2026-01-01-${ id }.jsonl`, id, 'Use indigo' );
		const readEntries = vi.spyOn( sessionStore, 'readPiFileEntries' );
		expect( await searchSessionMessages( root, 'indigo', [ id ] ) ).toHaveLength( 1 );
		expect( await searchSessionMessages( root, 'indigo', [ id ] ) ).toHaveLength( 1 );
		expect( readEntries ).toHaveBeenCalledTimes( 1 );
		expect( readEntries ).toHaveBeenCalledWith( file );

		await writeSession( path.basename( file ), id, 'Use violet' );
		expect( await searchSessionMessages( root, 'violet', [ id ] ) ).toHaveLength( 1 );
		expect( await searchSessionMessages( root, 'indigo', [ id ] ) ).toEqual( [] );
		expect( readEntries ).toHaveBeenCalledTimes( 2 );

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
			{ sessionId: id, entryId: 'two', snippet: 'Use coral' },
		] );
		expect( readEntries ).toHaveBeenCalledTimes( 3 );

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
			{ sessionId: id, entryId: 'one', snippet: 'A saved conversation' },
		] );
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
