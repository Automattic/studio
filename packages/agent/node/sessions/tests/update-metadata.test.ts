import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { readSessionsMetadata } from '@studio/common/lib/session-metadata';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { updateHydratedAiSessionMetadata } from '../manage';
import { createAiSession, listAiSessions } from '../store';

let root: string;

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
	const cache = filePath.replace( /\.jsonl$/, '.studio-summary-v1.json' );
	const saved = JSON.parse( await fs.readFile( cache, 'utf8' ) );
	saved.summary.id = id.slice( 0, 8 ) + '-other';
	await fs.writeFile( cache, JSON.stringify( saved ) );

	await updateHydratedAiSessionMetadata( root, id.slice( 0, 8 ), { archived: true } );
	expect( await readSessionsMetadata() ).toEqual( { [ id ]: { archived: true } } );

	saved.summary.id = id;
	saved.summary.filePath = 'wrong.jsonl';
	await fs.writeFile( cache, JSON.stringify( saved ) );
	await expect(
		updateHydratedAiSessionMetadata( root, id, { title: 'Moved' } )
	).resolves.toMatchObject( { id, filePath, title: 'Moved' } );

	await fs.writeFile( cache, '{broken' );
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

	const cache = path.join( root, 'renamed.studio-summary-v1.json' );
	const saved = JSON.parse( await fs.readFile( cache, 'utf8' ) );
	saved.summary.id = 'chat-b-fake';
	await fs.writeFile( cache, JSON.stringify( saved ) );
	await updateHydratedAiSessionMetadata( root, 'chat-b', { archived: true } );
	expect( await readSessionsMetadata() ).toEqual( {
		'chat-b': { title: 'Renamed', archived: true },
	} );
} );
