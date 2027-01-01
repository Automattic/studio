import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as locks from '@studio/common/lib/lockfile';
import { readChatQueues, writeChatQueue } from '../queue';
import {
	appendModelChangeEntry,
	appendStudioEntry,
	createAiSession,
	listAiSessions,
	readPiFileEntries,
} from '../store';
import type { StatOptions } from 'node:fs';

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

it( 'keeps overlapping writes on one parent chain even when one uses a prefix', async () => {
	const { filePath, id } = await createAiSession( root );
	await Promise.all( [
		appendModelChangeEntry( root, id, '', 'model' ),
		appendStudioEntry( root, id.slice( 0, 8 ), 'studio.session_context', {
			model: 'model',
			thinking: 'high',
		} ),
	] );
	const entries = await readPiFileEntries( filePath );
	expect( entries ).toHaveLength( 3 );
	expect( entries[ 1 ] ).toMatchObject( { type: 'model_change', parentId: id } );
	expect( entries[ 2 ] ).toMatchObject( { type: 'custom', parentId: entries[ 1 ].id } );
} );

it( 'checks the transcript before writing to an old filename with a wrong cached id', async () => {
	const { filePath } = await createAiSession( root );
	const renamed = path.join( root, 'renamed.jsonl' );
	await fs.rename( filePath, renamed );
	await listAiSessions( root );
	const cache = path.join( root, 'renamed.studio-summary-v1.json' );
	const cached = JSON.parse( await fs.readFile( cache, 'utf8' ) );
	cached.summary.id = 'wrong-chat';
	await fs.writeFile( cache, JSON.stringify( cached ) );

	await expect( writeChatQueue( root, 'wrong-chat', queue ) ).rejects.toThrow( 'not found' );
	await expect( appendModelChangeEntry( root, 'wrong-chat', '', 'model' ) ).rejects.toThrow(
		'not found'
	);
	expect( await readPiFileEntries( renamed ) ).toHaveLength( 1 );
	expect( await readChatQueues( root ) ).toEqual( [] );
} );

it( 'checks the actual file opened for append if the transcript was replaced', async () => {
	const { filePath, id } = await createAiSession( root );
	const replacement = await createAiSession( root );
	const open = fs.open;
	vi.spyOn( fs, 'open' ).mockImplementationOnce( async ( ...args ) => {
		await fs.rename( replacement.filePath, filePath );
		return open( ...args );
	} );
	await expect( appendModelChangeEntry( root, id, '', 'model' ) ).rejects.toThrow( 'not found' );
	expect( await readPiFileEntries( filePath ) ).toHaveLength( 1 );
} );

// Run the competing edit just before the path is checked, outside the JSON parser.
async function saveWithConcurrentEdit(
	id: string,
	filePath: string,
	change: ( attempt: number ) => Promise< string | void >
) {
	const stat = fs.stat;
	let attempts = 0;
	using spy = vi.spyOn( fs, 'stat' );
	spy.mockImplementation( async ( target, options ) => {
		if ( target !== filePath ) return stat( target, options );
		const replacement = await change( ++attempts );
		return stat( replacement ?? target, options );
	} );
	await appendModelChangeEntry( root, id, '', 'mine' );
}

it( 'selects a fresh parent after repeated writes with large entries', async () => {
	const { id, filePath } = await createAiSession( root );
	const peer = ( n: number ) =>
		fs.appendFile(
			filePath,
			JSON.stringify( { type: 'custom', id: 'peer-' + n, data: 'x'.repeat( 32768 ) } ) + '\n'
		);
	await peer( 0 );
	await saveWithConcurrentEdit( id, filePath, async ( attempt ) => {
		if ( attempt <= 7 ) await peer( attempt );
	} );
	const entries = await readPiFileEntries( filePath );
	expect( entries ).toHaveLength( 10 );
	expect( entries.at( -1 ) ).toMatchObject( { parentId: 'peer-7', modelId: 'mine' } );
} );

it.each( [
	[ 'a torn line', '{"id":"unfinished"', 'peer-3' ],
	[ 'a missing newline', '{"id":"last"}', 'last' ],
	[ 'a longer rewrite', '{"id":"new","data":"' + 'x'.repeat( 512 ) + '"}\n', 'new' ],
] )( 'rechecks the parent and newline after three changes and %s', async ( _, tail, parentId ) => {
	const { id, filePath } = await createAiSession( root );
	const header = await fs.readFile( filePath, 'utf8' );
	await saveWithConcurrentEdit( id, filePath, async ( attempt ) => {
		if ( attempt < 4 )
			return fs.appendFile( filePath, JSON.stringify( { id: 'peer-' + attempt } ) + '\n' );
		if ( attempt === 4 ) {
			if ( parentId === 'new' ) return fs.writeFile( filePath, header + tail );
			await fs.appendFile( filePath, tail );
		}
	} );
	expect( ( await readPiFileEntries( filePath ) ).at( -1 ) ).toMatchObject( {
		modelId: 'mine',
		parentId,
	} );
} );

it( 'rejects continuous edits without writing and lets the next save through', async () => {
	const { id, filePath } = await createAiSession( root );
	let attempts = 0;
	const write = saveWithConcurrentEdit( id, filePath, async ( attempt ) => {
		attempts = attempt;
		if ( attempt > 8 ) throw new Error( 'unbounded retry' );
		await fs.appendFile( filePath, JSON.stringify( { id: 'peer-' + attempt } ) + '\n' );
	} );
	await expect( write ).rejects.toThrow( 'Session changed while appending' );
	expect( attempts ).toBe( 8 );
	await appendModelChangeEntry( root, id, '', 'next' );
	const entries = await readPiFileEntries( filePath );
	expect( entries ).toHaveLength( 10 );
	expect( entries.at( -1 ) ).toMatchObject( { modelId: 'next', parentId: 'peer-8' } );
} );

it( 'picks up a shorter transcript when the same chat was truncated', async () => {
	const { id, filePath } = await createAiSession( root );
	const header = await fs.readFile( filePath, 'utf8' );
	await appendModelChangeEntry( root, id, '', 'first' );
	await saveWithConcurrentEdit( id, filePath, async ( attempt ) => {
		if ( attempt === 1 ) await fs.writeFile( filePath, header );
	} );
	expect( ( await readPiFileEntries( filePath ) ).at( -1 ) ).toMatchObject( { parentId: id } );
} );

it.each( [ 'replaced', 'overwritten', 'emptied' ] )(
	'stops if the open chat was %s on the last retry',
	async ( change ) => {
		const { id, filePath } = await createAiSession( root );
		const other = await createAiSession( root );
		const contents = change === 'emptied' ? '' : await fs.readFile( other.filePath, 'utf8' );
		await appendModelChangeEntry( root, id, '', 'first' );
		let expected = '';
		let attempts = 0;
		const write = saveWithConcurrentEdit( id, filePath, async ( attempt ) => {
			attempts = attempt;
			if ( attempt < 8 ) {
				return fs.appendFile(
					filePath,
					JSON.stringify( { type: 'model_change', id: 'peer-' + attempt } ) + '\n'
				);
			}
			if ( change === 'replaced' ) {
				// Windows can deny renaming over an open file. Check the replacement's real stats instead.
				expected = await fs.readFile( filePath, 'utf8' );
				return other.filePath;
			}
			expected = contents;
			await fs.writeFile( filePath, contents );
		} );
		await expect( write ).rejects.toThrow( 'not found' );
		expect( attempts ).toBe( 8 );
		expect( await fs.readFile( filePath, 'utf8' ) ).toBe( expected );
		if ( change === 'replaced' ) {
			expect( await fs.readFile( other.filePath, 'utf8' ) ).toBe( contents );
		}
	}
);

it( 'rejects a different file with the same session id when reopening for a retry', async () => {
	const { id, filePath } = await createAiSession( root );
	const replacement = filePath + '.replacement';
	await fs.copyFile( filePath, replacement );
	const open = fs.open;
	let opened = 0;
	vi.spyOn( fs, 'open' ).mockImplementation( ( target, ...rest ) =>
		open( target === filePath && ++opened === 2 ? replacement : target, ...rest )
	);
	const write = saveWithConcurrentEdit( id, filePath, async ( attempt ) => {
		if ( attempt === 1 ) await fs.appendFile( filePath, '{"id":"peer"}\n' );
	} );
	await expect( write ).rejects.toThrow( 'not found' );
	expect( opened ).toBe( 2 );
	expect( await readPiFileEntries( filePath ) ).toHaveLength( 2 );
	expect( await readPiFileEntries( replacement ) ).toHaveLength( 1 );
} );

it( 'distinguishes file IDs that round to the same JavaScript number', async () => {
	const { id, filePath } = await createAiSession( root );
	const first = BigInt( Number.MAX_SAFE_INTEGER + 1 );
	const stat = fs.stat;
	const withId = async ( ino: bigint, options?: StatOptions ) => {
		const stats = await stat( filePath, options );
		stats.ino = options?.bigint ? ino : Number( ino );
		return stats;
	};
	const open = fs.open;
	vi.spyOn( fs, 'open' ).mockImplementationOnce( async ( ...args ) => {
		const file = await open( ...args );
		vi.spyOn( file, 'stat' ).mockImplementation( ( options ) => withId( first, options ) );
		return file;
	} );
	vi.spyOn( fs, 'stat' ).mockImplementation( ( _, options ) =>
		withId( first + BigInt( 1 ), options )
	);
	await expect( appendModelChangeEntry( root, id, '', 'mine' ) ).rejects.toThrow( 'not found' );
	expect( await readPiFileEntries( filePath ) ).toHaveLength( 1 );
} );

it( 'never retries a write that may already have landed', async () => {
	const { id, filePath } = await createAiSession( root );
	const open = fs.open;
	vi.spyOn( fs, 'open' ).mockImplementationOnce( async ( ...args ) => {
		const file = await open( ...args );
		const append = file.appendFile.bind( file );
		vi.spyOn( file, 'appendFile' ).mockImplementationOnce( async ( ...params ) => {
			await append( ...params );
			throw new Error( 'failed after append' );
		} );
		return file;
	} );
	await expect( appendModelChangeEntry( root, id, '', 'mine' ) ).rejects.toThrow(
		'failed after append'
	);
	expect( await readPiFileEntries( filePath ) ).toHaveLength( 2 );
} );

it( 'saves the resolved id even if a queue request includes a different id', async () => {
	const { id } = await createAiSession( root );
	const body = { ...queue, sessionId: 'other' };
	await writeChatQueue( root, id, body );
	expect( await readChatQueues( root ) ).toEqual( [ { ...queue, sessionId: id } ] );
} );

it( 'leaves a queue staged by another process intact when replacing a damaged queue', async () => {
	const { id, filePath } = await createAiSession( root );
	const saved = filePath.replace( /\.jsonl$/, '.queue.json' );
	await fs.writeFile( saved, '{"messages":[' );
	expect( await readChatQueues( root ) ).toEqual( [] );

	// Older writers stage their next queue at this exact path.
	const other = { ...queue, pauseReason: 'error', sessionId: id };
	await fs.writeFile( `${ saved }.tmp`, JSON.stringify( other ) );
	await writeChatQueue( root, id, queue );
	expect( await readChatQueues( root ) ).toEqual( [ { ...queue, sessionId: id } ] );
	await fs.rename( `${ saved }.tmp`, saved );
	expect( await readChatQueues( root ) ).toEqual( [ other ] );
} );

it( 'cleans up its temporary file when a queue save fails and lets the next save through', async () => {
	const { id, filePath } = await createAiSession( root );
	const saved = filePath.replace( /\.jsonl$/, '.queue.json' );
	const folder = path.dirname( filePath );
	await fs.mkdir( saved );
	const before = await fs.readdir( folder );
	await expect( writeChatQueue( root, id, queue ) ).rejects.toThrow();
	expect( await fs.readdir( folder ) ).toEqual( before );
	await fs.rmdir( saved );
	await writeChatQueue( root, id, queue );
	expect( await readChatQueues( root ) ).toEqual( [ { ...queue, sessionId: id } ] );
} );

it( 'orders a queue clear with a save by prefix', async () => {
	const { id } = await createAiSession( root );
	const prefix = id.slice( 0, 8 );
	await Promise.all( [
		writeChatQueue( root, prefix, queue ),
		writeChatQueue( root, id, { messages: [] } ),
	] );
	expect( await readChatQueues( root ) ).toEqual( [] );
	await Promise.all( [
		writeChatQueue( root, id, { messages: [] } ),
		writeChatQueue( root, prefix, queue ),
	] );
	expect( await readChatQueues( root ) ).toEqual( [ { ...queue, sessionId: id } ] );
} );

it( 'keeps writes through equivalent paths in order', async () => {
	const { id, filePath } = await createAiSession( root );
	const paths = [ root, root + path.sep, root + path.sep + '.' ];
	const models = Array.from( { length: 12 }, ( _, i ) => String( i ) );
	await Promise.all(
		models.map( ( model, i ) => appendModelChangeEntry( paths[ i % paths.length ], id, '', model ) )
	);
	const entries = await readPiFileEntries( filePath );
	expect( entries.slice( 1 ) ).toMatchObject(
		models.map( ( modelId, i ) => ( { modelId, parentId: entries[ i ].id } ) )
	);
} );

it( 'saves the queue even when a legacy filename leaves only room for .queue.json.tmp', async () => {
	const { filePath, id } = await createAiSession( root );
	await fs.rename( filePath, path.join( root, id.padEnd( 240, '-' ) + '.jsonl' ) );
	await writeChatQueue( root, id, queue );
	expect( await readChatQueues( root ) ).toEqual( [ { ...queue, sessionId: id } ] );
} );

it( 'leaves a temporary file alone if another writer already owns it', async () => {
	const { id } = await createAiSession( root );
	const open = fs.open;
	let staged = '';
	vi.spyOn( fs, 'open' ).mockImplementation( async ( ...args ) => {
		if ( String( args[ 0 ] ).endsWith( '.tmp' ) ) {
			staged = String( args[ 0 ] );
			await fs.writeFile( staged, 'another writer' );
		}
		return open( ...args );
	} );
	await expect( writeChatQueue( root, id, queue ) ).rejects.toMatchObject( { code: 'EEXIST' } );
	expect( await fs.readFile( staged, 'utf8' ) ).toBe( 'another writer' );
	expect( await readChatQueues( root ) ).toEqual( [] );
} );

it.each( [ 'save', 'clear' ] )( 'checks the chat again before a queue %s', async ( action ) => {
	const { id, filePath } = await createAiSession( root );
	const other = await createAiSession( root );
	const existing = { messages: [ { ...queue.messages[ 0 ], id: 'existing' } ] };
	await writeChatQueue( root, id, existing );
	const folder = path.dirname( filePath );
	const before = await fs.readdir( folder );
	const stat = fs.stat;
	vi.spyOn( fs, 'stat' ).mockImplementation( ( target, options ) =>
		stat( target === filePath ? other.filePath : target, options )
	);
	await expect(
		writeChatQueue( root, id, action === 'save' ? queue : { messages: [] } )
	).rejects.toThrow( 'not found' );
	expect( await readChatQueues( root ) ).toEqual( [ { ...existing, sessionId: id } ] );
	expect( await fs.readdir( folder ) ).toEqual( before );
} );

it( 'checks the parent after a different process finishes its write', async () => {
	const { id, filePath } = await createAiSession( root );
	const acquire = locks.lockFileAsync;
	const lock = vi.spyOn( locks, 'lockFileAsync' );
	lock.mockImplementationOnce( async ( lockPath, options ) => {
		await acquire( lockPath, { wait: 0 } );
		try {
			await acquire( lockPath, options );
		} finally {
			await fs.appendFile( filePath, '{"id":"from-other"}\n' );
			await locks.unlockFileAsync( lockPath );
		}
	} );

	await appendModelChangeEntry( root, id, '', 'mine' );
	expect( lock ).toHaveBeenCalledTimes( 2 );
	const lockPath = lock.mock.calls[ 0 ][ 0 ];
	expect( lock.mock.calls[ 1 ][ 0 ] ).toBe( lockPath );
	await expect( fs.stat( lockPath ) ).rejects.toMatchObject( { code: 'ENOENT' } );
	const entries = await readPiFileEntries( filePath );
	expect( entries.at( -1 ) ).toMatchObject( { parentId: 'from-other', modelId: 'mine' } );
} );

it( 'keeps queue saves and clears independent of the append lock', async () => {
	const { id } = await createAiSession( root );
	const lock = vi.spyOn( locks, 'lockFileAsync' );
	await writeChatQueue( root, id, queue );
	await writeChatQueue( root, id, { messages: [] } );
	expect( lock ).not.toHaveBeenCalled();
} );

it.each( [ 'EACCES', 'ELOCKED' ] )(
	'rechecks the parent when a lock is unavailable with %s',
	async ( code ) => {
		const { id, filePath } = await createAiSession( root );
		const busy = Object.assign( new Error( 'lock unavailable' ), { code } );
		const lock = vi.spyOn( locks, 'lockFileAsync' ).mockRejectedValue( busy );
		const unlock = vi.spyOn( locks, 'unlockFileAsync' );
		await saveWithConcurrentEdit( id, filePath, async ( attempt ) => {
			if ( attempt === 1 ) await fs.appendFile( filePath, '{"id":"peer"}\n' );
		} );
		expect( lock ).toHaveBeenCalled();
		expect( unlock ).not.toHaveBeenCalled();
		const entries = await readPiFileEntries( filePath );
		expect( entries.at( -1 ) ).toMatchObject( { parentId: 'peer' } );
	}
);

it( 'reports unexpected lock errors before writing the chat', async () => {
	const { id, filePath } = await createAiSession( root );
	vi.spyOn( locks, 'lockFileAsync' ).mockRejectedValueOnce( new Error( 'unexpected' ) );
	await expect( appendModelChangeEntry( root, id, '', 'mine' ) ).rejects.toThrow( 'unexpected' );
	expect( await readPiFileEntries( filePath ) ).toHaveLength( 1 );
} );
