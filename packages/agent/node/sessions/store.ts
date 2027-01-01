import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import {
	buildAiSessionFileName,
	extractAiSessionIdFromFilePath,
	getCanonicalSessionId,
} from '@studio/agent/node/sessions/file-naming';
import { migrateLegacyFileInPlace } from '@studio/agent/node/sessions/migration';
import { getAiSessionsDirectoryForDate } from '@studio/agent/node/sessions/paths';
import { readNonEmptyLines } from '@studio/agent/node/sessions/read-lines';
import { readAiSessionSummaryFromEntries } from '@studio/agent/node/sessions/summary';
import { readCachedSessionSummary } from './summary-cache';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type {
	StudioCustomEntryDataMap,
	StudioCustomEntryType,
} from '@studio/agent/protocol/sessions/entry-types';
import type { AiSessionSummary, LoadedAiSession } from '@studio/agent/protocol/sessions/types';

// Summaries are read a few files at a time: each streams a whole session file,
// and a long session with screenshots can be hundreds of megabytes.
const SUMMARY_READ_CONCURRENCY = 4;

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

// Check exact Pi filenames alongside renamed files so a newer copy still wins.
// Without an exact match, preserve the original order for prefix and legacy lookups.
export function partitionSessionFiles( files: string[], ids: ReadonlySet< string > ) {
	const candidates: string[] = [];
	const others: string[] = [];
	let matched = false;
	for ( const file of files ) {
		const id = getCanonicalSessionId( file );
		if ( id && ! ids.has( id ) ) {
			others.push( file );
		} else {
			if ( id ) matched = true;
			candidates.push( file );
		}
	}
	return matched ? { candidates, others } : { candidates: [], others: files };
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
		const { candidates } = partitionSessionFiles( filePaths, new Set( [ sessionIdOrPrefix ] ) );
		if ( candidates.length ) {
			const exact = ( await readAiSessionSummaries( candidates ) ).find(
				( session ) => session.id === sessionIdOrPrefix
			);
			if ( exact ) return exact;
		}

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

export async function resolveSessionByIdOrPrefix(
	rootDirectory: string,
	sessionIdOrPrefix: string
) {
	const filePaths = await listSessionFilesRecursively( rootDirectory );
	return resolveSessionFromFiles(
		filePaths,
		matchingSessionFiles( filePaths, sessionIdOrPrefix ),
		sessionIdOrPrefix
	);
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

async function readLastEntryId( filePath: string ): Promise< string | null > {
	const entries = await readPiFileEntries( filePath );
	for ( let i = entries.length - 1; i >= 0; i -= 1 ) {
		const id = ( entries[ i ] as { id?: unknown } ).id;
		if ( typeof id === 'string' && id.length > 0 ) return id;
	}
	return null;
}

export async function appendStudioEntry< T extends StudioCustomEntryType >(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	customType: T,
	data: StudioCustomEntryDataMap[ T ]
): Promise< void > {
	const summary = await resolveSessionByIdOrPrefix( rootDirectory, sessionIdOrPrefix );
	const parentId = await readLastEntryId( summary.filePath );
	const entry = {
		type: 'custom',
		id: shortId(),
		parentId,
		timestamp: new Date().toISOString(),
		customType,
		data,
	};
	await fs.appendFile( summary.filePath, JSON.stringify( entry ) + '\n', { encoding: 'utf8' } );
}

export async function appendModelChangeEntry(
	rootDirectory: string,
	sessionIdOrPrefix: string,
	provider: string,
	modelId: string
): Promise< void > {
	const summary = await resolveSessionByIdOrPrefix( rootDirectory, sessionIdOrPrefix );
	const parentId = await readLastEntryId( summary.filePath );
	const entry = {
		type: 'model_change',
		id: shortId(),
		parentId,
		timestamp: new Date().toISOString(),
		provider,
		modelId,
	};
	await fs.appendFile( summary.filePath, JSON.stringify( entry ) + '\n', { encoding: 'utf8' } );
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
