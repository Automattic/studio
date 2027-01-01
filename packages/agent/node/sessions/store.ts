import crypto from 'crypto';
import fs, { type FileHandle } from 'fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'path';
import {
	buildAiSessionFileName,
	extractAiSessionIdFromFilePath,
} from '@studio/agent/node/sessions/file-naming';
import { migrateLegacyFileInPlace } from '@studio/agent/node/sessions/migration';
import { getAiSessionsDirectoryForDate } from '@studio/agent/node/sessions/paths';
import { readNonEmptyLines } from '@studio/agent/node/sessions/read-lines';
import { readAiSessionSummaryFromEntries } from '@studio/agent/node/sessions/summary';
import { isPiHeader } from '@studio/agent/protocol/sessions/summarize-entries';
import { captureException } from '@studio/common/lib/error-reporting';
import { lockFileAsync, unlockFileAsync } from '@studio/common/lib/lockfile';
import { readCachedSessionSummary } from './summary-cache';
import type {
	CustomEntry,
	FileEntry,
	ModelChangeEntry,
	SessionEntry,
} from '@earendil-works/pi-coding-agent';
import type {
	StudioCustomEntryDataMap,
	StudioCustomEntryType,
} from '@studio/agent/protocol/sessions/entry-types';
import type { AiSessionSummary, LoadedAiSession } from '@studio/agent/protocol/sessions/types';
import type { BigIntStats } from 'node:fs';

// Summaries are read a few files at a time: each streams a whole session file,
// and a long session with screenshots can be hundreds of megabytes.
const SUMMARY_READ_CONCURRENCY = 4;
// Give busy transcripts four immediate reads, then up to 15 ms of backoff.
const PARENT_READ_DELAYS_MS = [ 0, 0, 0, 0, 1, 2, 4, 8 ];

function isMissingFile( error: unknown ): boolean {
	return ( error as NodeJS.ErrnoException ).code === 'ENOENT';
}

// Migrates the file in place on first read, then streams the (now-pi-format)
// JSONL as pi `SessionEntry` records.
export async function* streamPiFileEntries(
	filePath: string,
	signal?: AbortSignal
): AsyncGenerator< SessionEntry > {
	await migrateLegacyFileInPlace( filePath, '~/Studio' );
	for await ( const line of readNonEmptyLines( filePath ) ) {
		signal?.throwIfAborted();
		let entry: SessionEntry;
		try {
			entry = JSON.parse( line ) as SessionEntry;
		} catch {
			continue; // malformed line
		}
		yield entry;
	}
}

export async function readPiFileEntries( filePath: string ): Promise< SessionEntry[] > {
	const entries: SessionEntry[] = [];
	try {
		for await ( const entry of streamPiFileEntries( filePath ) ) {
			entries.push( entry );
		}
	} catch ( error ) {
		if ( isMissingFile( error ) ) return [];
		throw error;
	}
	return entries;
}

export async function listSessionFilesRecursively(
	directory: string,
	extension = '.jsonl'
): Promise< string[] > {
	try {
		const entries = await fs.readdir( directory, { withFileTypes: true, encoding: 'utf8' } );

		const nestedFiles = await Promise.all(
			entries.map( async ( entry ) => {
				const fullPath = path.join( directory, entry.name );

				if ( entry.isDirectory() ) {
					return listSessionFilesRecursively( fullPath, extension );
				}

				if ( entry.isFile() && entry.name.endsWith( extension ) ) {
					return [ fullPath ];
				}

				return [];
			} )
		);

		return nestedFiles.flat();
	} catch ( error ) {
		const fsError = error as NodeJS.ErrnoException;
		if ( fsError.code === 'ENOENT' ) {
			return [];
		}

		throw error;
	}
}

async function readAiSessionSummary( filePath: string ): Promise< AiSessionSummary | undefined > {
	try {
		return await readAiSessionSummaryFromEntries( filePath, streamPiFileEntries( filePath ) );
	} catch ( error ) {
		if ( isMissingFile( error ) ) return undefined;
		throw error;
	}
}

// Leaves out the files that can't be read.
async function readAiSessionSummaries( filePaths: string[] ): Promise< AiSessionSummary[] > {
	const summaries: Array< AiSessionSummary | undefined > = [];
	let next = 0;
	const worker = async () => {
		while ( next < filePaths.length ) {
			const index = next++;
			summaries[ index ] = await readCachedSessionSummary(
				filePaths[ index ],
				readAiSessionSummary
			).catch( () => undefined );
		}
	};
	await Promise.all( Array.from( { length: SUMMARY_READ_CONCURRENCY }, worker ) );
	return summaries
		.filter( ( session ): session is AiSessionSummary => !! session )
		.sort( ( a, b ) => Date.parse( b.updatedAt ) - Date.parse( a.updatedAt ) );
}

function matchingSessionFiles( filePaths: string[], sessionIdOrPrefix: string ): string[] {
	return filePaths.filter( ( filePath ) =>
		extractAiSessionIdFromFilePath( filePath ).startsWith( sessionIdOrPrefix )
	);
}

function selectSessionByIdOrPrefix(
	sessions: AiSessionSummary[],
	sessionIdOrPrefix: string
): AiSessionSummary {
	const exactMatch = sessions.find( ( session ) => session.id === sessionIdOrPrefix );
	const candidates = exactMatch
		? [ exactMatch ]
		: sessions.filter( ( session ) => session.id.startsWith( sessionIdOrPrefix ) );

	if ( candidates.length === 0 ) {
		throw new Error( `Code session not found: ${ sessionIdOrPrefix }` );
	}

	if ( candidates.length > 1 ) {
		const sample = candidates
			.slice( 0, 5 )
			.map( ( session ) => session.id )
			.join( ', ' );
		throw new Error(
			`Session id prefix is ambiguous: ${ sessionIdOrPrefix }. Matches: ${ sample }${
				candidates.length > 5 ? ', …' : ''
			}`
		);
	}

	return candidates[ 0 ];
}

// Names normally identify the candidates. Older file names fall back to checking
// the summary from each file.
async function resolveSessionFromFiles(
	filePaths: string[],
	matchingFiles: string[],
	sessionIdOrPrefix: string
): Promise< AiSessionSummary > {
	if ( matchingFiles.length === 0 ) {
		return selectSessionByIdOrPrefix(
			await readAiSessionSummaries( filePaths ),
			sessionIdOrPrefix
		);
	}
	const summaries = await Promise.all( matchingFiles.map( readAiSessionSummary ) );
	return selectSessionByIdOrPrefix(
		summaries.filter( ( session ): session is AiSessionSummary => !! session ),
		sessionIdOrPrefix
	);
}

async function resolveSessionByIdOrPrefix( rootDirectory: string, sessionIdOrPrefix: string ) {
	const filePaths = await listSessionFilesRecursively( rootDirectory );
	return resolveSessionFromFiles(
		filePaths,
		matchingSessionFiles( filePaths, sessionIdOrPrefix ),
		sessionIdOrPrefix
	);
}

function parseEntry( line: string ): FileEntry | undefined {
	const text = line.trim();
	if ( ! text ) return undefined;
	try {
		return JSON.parse( text );
	} catch {
		return undefined;
	}
}

async function readHeaderId( file: FileHandle ): Promise< string | undefined > {
	// Close the reader as soon as the header is found so it stops reading ahead.
	using lines = file.readLines( { start: 0, autoClose: false, highWaterMark: 4096 } );
	for await ( const line of lines ) {
		const header = parseEntry( line );
		if ( isPiHeader( header ) ) return header.id;
	}
}

// Other app processes can choose the same parent between recheck and append.
// A crashed writer leaves a lock for seconds. Bound the wait and keep rechecking
// the transcript even without the lock, since Pi can write independently.
async function tryLockAppend( rootDirectory: string, stats: BigIntStats ) {
	const key = crypto
		.createHash( 'sha256' )
		.update( `${ stats.dev }:${ stats.ino }` )
		.digest( 'hex' );
	const lockPath = path.resolve( rootDirectory, `.studio-append-${ key }.lock` );
	for ( let attempt = 0; ; attempt++ ) {
		try {
			await lockFileAsync( lockPath, { wait: 0 } );
			return {
				[ Symbol.asyncDispose ]: () => unlockFileAsync( lockPath ).catch( captureException ),
			};
		} catch ( error ) {
			const code = ( error as NodeJS.ErrnoException ).code;
			if ( code === 'EACCES' || code === 'EPERM' || code === 'EROFS' ) return;
			if ( code !== 'ELOCKED' ) throw error;
			if ( attempt === 12 ) return;
			await delay( 1 );
		}
	}
}

// Start the chain before the directory lookup, which can finish out of order.
// A prefix and the full id can both refer to the same transcript.
const pendingWrites = new Map< string, Promise< void > >();

export async function withSessionWrite(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	mode: 'append' | 'queue',
	write: ( session: {
		id: string;
		filePath: string;
		file: FileHandle;
		size: number;
		recheck: () => Promise< { changed: boolean } >;
	} ) => Promise< void | 'retry' >
): Promise< void > {
	const run = async () => {
		const filePaths = await listSessionFilesRecursively( rootDirectory );
		const matches = matchingSessionFiles( filePaths, sessionIdOrPrefix );
		const resolved =
			matches.length === 1
				? undefined
				: await resolveSessionFromFiles( filePaths, matches, sessionIdOrPrefix );
		const filePath = resolved?.filePath ?? matches[ 0 ];

		await migrateLegacyFileInPlace( filePath, '~/Studio' );
		const flags = mode === 'append' ? fs.constants.O_RDWR | fs.constants.O_APPEND : 'r';
		await using original = await fs.open( filePath, flags );
		const identity = await original.stat( { bigint: true } );
		await using lock =
			mode === 'append' ? await tryLockAppend( rootDirectory, identity ) : undefined;
		const initial = lock ? await original.stat( { bigint: true } ) : identity;
		const sameFile = ( stats: BigIntStats ) =>
			stats.ino === initial.ino && stats.dev === initial.dev;
		let expectedId = resolved?.id;
		for ( const [ attempt, wait ] of PARENT_READ_DELAYS_MS.entries() ) {
			if ( wait ) await delay( wait );
			// readLines retains listeners until close. Keep the original open to pin its identity.
			await using retry = attempt ? await fs.open( filePath, flags ) : undefined;
			const file = retry ?? original;
			const stats = retry ? await retry.stat( { bigint: true } ) : initial;
			const id = sameFile( stats ) ? await readHeaderId( file ) : undefined;
			if (
				! id ||
				( expectedId !== undefined ? id !== expectedId : ! id.startsWith( sessionIdOrPrefix ) )
			) {
				throw new Error( `Code session not found: ${ sessionIdOrPrefix }` );
			}
			expectedId = id;
			const recheck = async () => {
				const after = await fs.stat( filePath, { bigint: true } );
				const changed =
					after.size !== stats.size ||
					after.mtimeNs !== stats.mtimeNs ||
					after.ctimeNs !== stats.ctimeNs;
				if ( ! sameFile( after ) || ( changed && ( await readHeaderId( file ) ) !== id ) ) {
					throw new Error( `Code session not found: ${ sessionIdOrPrefix }` );
				}
				return { changed };
			};
			const result = await write( { id, filePath, file, size: Number( stats.size ), recheck } );
			if ( result !== 'retry' ) return;
		}
		throw new Error( `Session changed while appending: ${ sessionIdOrPrefix }` );
	};
	const key = `${ path.resolve( rootDirectory ) }\0${ sessionIdOrPrefix }`;
	const previous = [ ...pendingWrites ]
		.filter( ( [ other ] ) => other.startsWith( key ) || key.startsWith( other ) )
		.map( ( [ , promise ] ) => promise );
	const next = Promise.allSettled( previous ).then( run );
	pendingWrites.set( key, next );
	try {
		await next;
	} finally {
		if ( pendingWrites.get( key ) === next ) pendingWrites.delete( key );
	}
}

async function pruneEmptySessionDirectories(
	rootDirectory: string,
	startDirectory: string
): Promise< void > {
	let currentDirectory = startDirectory;

	while (
		currentDirectory.startsWith( rootDirectory + path.sep ) &&
		currentDirectory !== rootDirectory
	) {
		try {
			await fs.rmdir( currentDirectory );
		} catch ( error ) {
			const fsError = error as NodeJS.ErrnoException;
			if ( fsError.code === 'ENOTEMPTY' || fsError.code === 'ENOENT' ) {
				return;
			}

			throw error;
		}

		currentDirectory = path.dirname( currentDirectory );
	}
}

export async function listAiSessions( rootDirectory: string ): Promise< AiSessionSummary[] > {
	return readAiSessionSummaries( await listSessionFilesRecursively( rootDirectory ) );
}

export async function loadAiSession(
	rootDirectory: string,
	sessionIdOrPrefix: string
): Promise< LoadedAiSession > {
	const filePaths = await listSessionFilesRecursively( rootDirectory );
	const matchingFiles = matchingSessionFiles( filePaths, sessionIdOrPrefix );
	if ( matchingFiles.length === 1 ) {
		const [ filePath ] = matchingFiles;
		const entries = await readPiFileEntries( filePath );
		const summary = await readAiSessionSummaryFromEntries( filePath, entries );
		return {
			summary: selectSessionByIdOrPrefix( summary ? [ summary ] : [], sessionIdOrPrefix ),
			entries,
		};
	}
	const summary = await resolveSessionFromFiles( filePaths, matchingFiles, sessionIdOrPrefix );
	const entries = await readPiFileEntries( summary.filePath );
	return { summary, entries };
}

export interface CreateAiSessionOptions {
	threadOrigin?: StudioCustomEntryDataMap[ 'studio.thread_origin' ];
	channelId?: string;
	isChannelMain?: boolean;
	site?: {
		id?: string;
		name: string;
		path: string;
		remoteSite?: string;
		url?: string;
	};
}

const PI_SESSION_VERSION = 3;
const PI_SESSION_CWD = '~/Studio';

function shortId(): string {
	return crypto.randomUUID().slice( 0, 8 );
}

export async function createAiSession(
	rootDirectory: string,
	options: CreateAiSessionOptions = {}
): Promise< AiSessionSummary > {
	const startedAt = new Date();
	const sessionId = crypto.randomUUID();
	const directory = getAiSessionsDirectoryForDate( rootDirectory, startedAt );
	const fileName = buildAiSessionFileName( startedAt, sessionId );
	const filePath = path.join( directory, fileName );

	await fs.mkdir( directory, { recursive: true } );

	const isoTs = startedAt.toISOString();
	const lines: string[] = [
		JSON.stringify( {
			type: 'session',
			version: PI_SESSION_VERSION,
			id: sessionId,
			timestamp: isoTs,
			cwd: PI_SESSION_CWD,
		} ),
	];
	const entries: SessionEntry[] = [];
	if ( options.channelId || options.isChannelMain ) {
		const entry = {
			type: 'custom' as const,
			id: shortId(),
			parentId: null,
			timestamp: isoTs,
			customType: 'studio.channel_selected',
			data: {
				channelId: options.channelId,
				...( options.isChannelMain && { isChannelMain: true } ),
			},
		};
		entries.push( entry );
		lines.push( JSON.stringify( entry ) );
	}
	if ( options.site ) {
		const entry = {
			type: 'custom' as const,
			id: shortId(),
			parentId: entries.at( -1 )?.id ?? null,
			timestamp: isoTs,
			customType: 'studio.site_selected',
			data: {
				siteName: options.site.name,
				sitePath: options.site.path,
				siteId: options.site.id,
				remoteSite: options.site.remoteSite,
				url: options.site.url,
			},
		};
		entries.push( entry as SessionEntry );
		lines.push( JSON.stringify( entry ) );
	}

	if ( options.threadOrigin ) {
		const entry = {
			type: 'custom' as const,
			id: shortId(),
			parentId: entries.at( -1 )?.id ?? null,
			timestamp: isoTs,
			customType: 'studio.thread_origin',
			data: options.threadOrigin,
		};
		entries.push( entry );
		lines.push( JSON.stringify( entry ) );
	}

	await fs.writeFile( filePath, lines.join( '\n' ) + '\n', { encoding: 'utf8' } );

	const allEntries = [
		{
			type: 'session' as const,
			id: sessionId,
			timestamp: isoTs,
		},
		...entries,
	];
	const summary = await readAiSessionSummaryFromEntries(
		filePath,
		allEntries as Array< SessionEntry | { type: 'session'; id: string; timestamp: string } >
	);
	if ( ! summary ) {
		throw new Error( 'Failed to build summary for newly created session' );
	}
	return summary;
}

async function readLastEntryId(
	file: FileHandle,
	tail: string,
	wholeFile: boolean
): Promise< string | null > {
	const lines = tail.split( /[\r\n]/ );
	// The first line may start in the middle of an entry, even if it looks like JSON.
	for ( let i = lines.length - 1; i >= ( wholeFile ? 0 : 1 ); i-- ) {
		const id = parseEntry( lines[ i ] )?.id;
		if ( typeof id === 'string' && id ) return id;
	}

	// A screenshot in the last entry can put its start outside the tail.
	let lastId: string | null = null;
	for await ( const line of file.readLines( { start: 0, autoClose: false } ) ) {
		const id = parseEntry( line )?.id;
		if ( typeof id === 'string' && id ) lastId = id;
	}
	return lastId;
}

async function appendEntry(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	fields:
		| Pick< CustomEntry, 'type' | 'customType' | 'data' >
		| Pick< ModelChangeEntry, 'type' | 'provider' | 'modelId' >
): Promise< void > {
	await withSessionWrite( rootDirectory, sessionIdOrPrefix, 'append', async ( session ) => {
		const { file, size, recheck } = session;
		const buffer = Buffer.alloc( Math.min( size, 16 * 1024 ) );
		const { bytesRead } = await file.read( buffer, 0, buffer.length, size - buffer.length );
		const tail = bytesRead === buffer.length ? buffer.toString( 'utf8' ) : '';
		const parentId = await readLastEntryId( file, tail, bytesRead === size );
		const { type, ...data } = fields;
		const entry = { type, id: shortId(), parentId, timestamp: new Date().toISOString(), ...data };
		const line = ( tail.endsWith( '\n' ) ? '' : '\n' ) + JSON.stringify( entry ) + '\n';

		const { changed } = await recheck();
		if ( changed ) return 'retry';
		await file.appendFile( line );
	} );
}

export async function appendStudioEntry< T extends StudioCustomEntryType >(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	customType: T,
	data: StudioCustomEntryDataMap[ T ]
): Promise< void > {
	await appendEntry( rootDirectory, sessionIdOrPrefix, { type: 'custom', customType, data } );
}

export async function appendModelChangeEntry(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	provider: string,
	modelId: string
): Promise< void > {
	await appendEntry( rootDirectory, sessionIdOrPrefix, {
		type: 'model_change',
		provider,
		modelId,
	} );
}

export async function deleteAiSession(
	rootDirectory: string,
	sessionIdOrPrefix: string
): Promise< AiSessionSummary > {
	const sessionToDelete = await resolveSessionByIdOrPrefix( rootDirectory, sessionIdOrPrefix );
	await fs.rm( sessionToDelete.filePath, { force: false } );

	// Sweep sidecars sharing the JSONL's stem: legacy files like
	// `.openai-state.json` and directories like `.screenshots`. Best-effort.
	const sessionDir = path.dirname( sessionToDelete.filePath );
	const baseName = path.basename( sessionToDelete.filePath, '.jsonl' );
	try {
		const siblings = await fs.readdir( sessionDir );
		await Promise.all(
			siblings
				.filter( ( name ) => name.startsWith( `${ baseName }.` ) && name !== `${ baseName }.jsonl` )
				.map( ( name ) =>
					fs
						.rm( path.join( sessionDir, name ), { force: true, recursive: true } )
						.catch( () => undefined )
				)
		);
	} catch {
		// Directory disappeared between rm and readdir, or readdir failed —
		// either way the JSONL is gone, which is what we promised.
	}

	await pruneEmptySessionDirectories( rootDirectory, sessionDir );

	return sessionToDelete;
}
