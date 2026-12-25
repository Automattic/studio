import { appendFileSync } from 'node:fs';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { readSessionsMetadata } from '@studio/common/lib/session-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { updateHydratedAiSessionMetadata } from '../manage';
import { createAiSession, listAiSessions } from '../store';

let root: string;

async function editCachedSummary( filePath: string, patch: Record< string, unknown > ) {
	const cache = filePath.replace( /\.jsonl$/, '.studio-summary-v1.json' );
	const saved = JSON.parse( await fs.readFile( cache, 'utf8' ) );
	Object.assign( saved.summary, patch );
	await fs.writeFile( cache, JSON.stringify( saved ) );
}

beforeEach( async () => {
	root = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-metadata-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', root );
} );

afterEach( async () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	await fs.rm( root, { recursive: true, force: true } );
} );

it( 'uses a current summary for metadata changes and picks up new replies', async () => {
	const { id, filePath } = await createAiSession( root );
	const large = JSON.stringify( {
		type: 'message',
		message: { role: 'toolResult', content: [ { type: 'image', data: 'A'.repeat( 128 * 1024 ) } ] },
	} );
	await fs.appendFile( filePath, large + '\n' );
	const [ listed ] = await listAiSessions( root );

	const parse = vi.spyOn( JSON, 'parse' );
	const renamed = await updateHydratedAiSessionMetadata( root, id, { title: 'New title' } );
	expect( parse ).not.toHaveBeenCalledWith( large );
	parse.mockRestore();
	expect( renamed ).toMatchObject( { id, title: 'New title', eventCount: listed.eventCount } );

	await fs.appendFile(
		filePath,
		JSON.stringify( {
			type: 'message',
			message: {
				role: 'assistant',
				content: [ { type: 'text', text: 'New reply' } ],
			},
		} ) + '\n'
	);

	const archived = await updateHydratedAiSessionMetadata( root, id.slice( 0, 8 ), {
		archived: true,
		unread: true,
	} );
	expect( archived ).toMatchObject( {
		id,
		title: 'New title',
		archived: true,
		unread: true,
		assistantReplyPreview: 'New reply',
		eventCount: listed.eventCount + 1,
	} );
	await updateHydratedAiSessionMetadata( root, id, { unread: false } );
	expect( await readSessionsMetadata() ).toEqual( {
		[ id ]: { title: 'New title', archived: true },
	} );
} );

it( 'checks a cached id against the transcript before updating a chat by prefix', async () => {
	const { id, filePath } = await createAiSession( root );
	await listAiSessions( root );
	await editCachedSummary( filePath, { id: id.slice( 0, 8 ) + '-other' } );

	await updateHydratedAiSessionMetadata( root, id.slice( 0, 8 ), { archived: true } );
	expect( await readSessionsMetadata() ).toEqual( { [ id ]: { archived: true } } );

	await editCachedSummary( filePath, { filePath: 'wrong.jsonl' } );
	await expect(
		updateHydratedAiSessionMetadata( root, id, { title: 'Moved' } )
	).resolves.toMatchObject( { id, filePath, title: 'Moved' } );

	await fs.writeFile( filePath.replace( /\.jsonl$/, '.studio-summary-v1.json' ), '{broken' );
	await expect(
		updateHydratedAiSessionMetadata( root, id, { title: 'Rebuilt' } )
	).resolves.toMatchObject( { id, title: 'Rebuilt' } );
	await fs.rm( filePath );
	await expect( updateHydratedAiSessionMetadata( root, id, { title: 'Missing' } ) ).rejects.toThrow(
		'not found'
	);
} );

it( 'rejects ambiguous prefixes and still resolves renamed transcripts', async () => {
	for ( const id of [ 'chat-a', 'chat-b' ] ) {
		await fs.writeFile(
			path.join( root, id + '.jsonl' ),
			JSON.stringify( { type: 'session', id, timestamp: '2026-01-01T00:00:00Z' } ) + '\n'
		);
	}
	await expect(
		updateHydratedAiSessionMetadata( root, 'chat', { archived: true } )
	).rejects.toThrow( 'ambiguous' );
	expect( await readSessionsMetadata() ).toEqual( {} );
	await fs.rename( path.join( root, 'chat-b.jsonl' ), path.join( root, 'renamed.jsonl' ) );
	await expect(
		updateHydratedAiSessionMetadata( root, 'chat-b', { title: 'Renamed' } )
	).resolves.toMatchObject( { id: 'chat-b', title: 'Renamed' } );

	await editCachedSummary( path.join( root, 'renamed.jsonl' ), { id: 'chat-b-fake' } );
	await updateHydratedAiSessionMetadata( root, 'chat-b', { archived: true } );
	expect( await readSessionsMetadata() ).toEqual( {
		'chat-b': { title: 'Renamed', archived: true },
	} );
} );

it( 'keeps ambiguous prefixes ambiguous when a renamed sibling has a bad cached id', async () => {
	for ( const [ name, id ] of [
		[ 'one', 'chat-a' ],
		[ 'two', 'chat-b' ],
	] ) {
		await fs.writeFile(
			path.join( root, name + '.jsonl' ),
			JSON.stringify( { type: 'session', id, timestamp: '2026-01-01T00:00:00Z' } ) + '\n'
		);
	}
	await listAiSessions( root );
	await editCachedSummary( path.join( root, 'two.jsonl' ), { id: 'unrelated' } );

	await expect(
		updateHydratedAiSessionMetadata( root, 'chat', { archived: true } )
	).rejects.toThrow( 'ambiguous' );
	expect( await readSessionsMetadata() ).toEqual( {} );
} );

it( 'returns a reply appended while checking a cached summary', async () => {
	const { id, filePath } = await createAiSession( root );
	await listAiSessions( root );

	const parse = JSON.parse;
	const spy = vi.spyOn( JSON, 'parse' ).mockImplementation( ( ...args ) => {
		const value = parse( ...args );
		if ( value?.summary?.id === id ) {
			spy.mockRestore();
			appendFileSync(
				filePath,
				JSON.stringify( {
					type: 'message',
					message: { role: 'assistant', content: [ { type: 'text', text: 'Just added' } ] },
				} ) + '\n'
			);
		}
		return value;
	} );

	const updated = await updateHydratedAiSessionMetadata( root, id, { title: 'Changed' } );
	expect( updated ).toMatchObject( { title: 'Changed', assistantReplyPreview: 'Just added' } );
} );

it.each( [
	{ eventCount: -1 },
	{ selectedRemoteSiteId: {} },
	{ assistantReplyPreview: [] },
	{ endReason: 'invalid' },
] )( 'rebuilds a current summary with invalid fields %j', async ( fields ) => {
	const summary = await createAiSession( root );
	await listAiSessions( root );
	await editCachedSummary( summary.filePath, fields );

	const updated = await updateHydratedAiSessionMetadata( root, summary.id, { title: 'Changed' } );
	expect( updated ).toEqual( { ...summary, title: 'Changed' } );
} );

it( 'verifies an exact match for a renamed chat without reading unrelated transcript headers', async () => {
	const target = await createAiSession( root );
	const other = await createAiSession( root );
	const renamed = path.join( root, 'renamed.jsonl' );
	await fs.rename( target.filePath, renamed );
	await listAiSessions( root );
	const header = ( await fs.readFile( renamed, 'utf8' ) ).trim();
	const unrelated = ( await fs.readFile( other.filePath, 'utf8' ) ).trim();

	const parse = vi.spyOn( JSON, 'parse' );
	const updated = await updateHydratedAiSessionMetadata( root, target.id, { title: 'New' } );
	expect( parse ).toHaveBeenCalledWith( header );
	expect( parse ).not.toHaveBeenCalledWith( unrelated );
	expect( updated ).toMatchObject( { id: target.id, filePath: renamed, title: 'New' } );
} );

it( 'rescans renamed chats if the cached exact match belongs to another transcript', async () => {
	const target = await createAiSession( root );
	const other = await createAiSession( root );
	const renamed = path.join( root, 'renamed.jsonl' );
	await fs.rename( target.filePath, renamed );
	await listAiSessions( root );
	await editCachedSummary( renamed, { id: 'wrong' } );
	await editCachedSummary( other.filePath, { id: target.id } );

	const updated = await updateHydratedAiSessionMetadata( root, target.id, { archived: true } );
	expect( updated ).toMatchObject( { id: target.id, filePath: renamed } );
	expect( await readSessionsMetadata() ).toEqual( { [ target.id ]: { archived: true } } );
} );

it( 'keeps the most recently updated copy of a renamed chat', async () => {
	const target = await createAiSession( root );
	const older = path.join( root, 'older.jsonl' );
	const newer = path.join( root, 'newer.jsonl' );
	await fs.rename( target.filePath, older );
	await fs.copyFile( older, newer );
	const entry = { type: 'model_change', modelId: 'next', timestamp: '2099-01-01T00:00:00Z' };
	await fs.appendFile( newer, JSON.stringify( entry ) + '\n' );
	await listAiSessions( root );

	const updated = await updateHydratedAiSessionMetadata( root, target.id, { title: 'New' } );
	expect( updated ).toMatchObject( { id: target.id, filePath: newer, updatedAt: entry.timestamp } );
} );
