/**
 * The checkpoint store: each site's checkpoints in one SQLite file in Studio's config folder,
 * outside the site, so nothing of them ends up in the site's files, exports or pushes.
 *
 * The file keeps every version of every path in the site folder, each held by a range of
 * checkpoints: from the first that has it up to the first that no longer does (open while the
 * latest one has it). File contents are stored once per chunk, keyed by hash. A save compares the
 * folder with what the latest checkpoint holds and stores only what changed. When nothing changed,
 * an automatic save adds nothing: the latest checkpoint serves it instead. Deleting a checkpoint drops the
 * versions and chunks no other checkpoint holds, and the file shrinks by them.
 *
 * Only this module reads or writes a store. It holds no site operation: its callers hold the one
 * they need.
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { readConfig } from '@studio/common/lib/config/store';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import {
	checkpointOriginSchema,
	type Checkpoint,
	type CheckpointOrigin,
} from '@studio/common/sites/checkpoints';
import { __ } from '@wordpress/i18n';
import { isAlreadyCompressedFile } from 'cli/lib/already-compressed-file';
import { LoggerError } from 'cli/lib/logger-error';
import { needsSqliteSetup } from 'cli/lib/sqlite-integration';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { Logger } from 'cli/logger';
import type { DatabaseSync } from 'node:sqlite';

type StoreSite = Pick< ConfigSite, 'id' | 'path' >;

const STORE_FILE = 'checkpoints.sqlite';
const DATABASE_PATH = 'wp-content/database/.ht.sqlite';
// SQLite keeps the database's recent writes in these while it is open. The copy a save makes holds
// them, so they aren't stored, and a restore removes them.
const DATABASE_COMPANIONS = [ '-wal', '-shm', '-journal' ].map(
	( suffix ) => DATABASE_PATH + suffix
);
// Small enough that a few changed rows change a few chunks of the database, large enough that the
// list of a large database's chunks stays small. Four chunks that don't compress, with their row
// headers, fill one of the store's 64 KB pages; a full 16 KB would fit only three, and smaller
// pages would spill every chunk into partly used overflow pages.
const CHUNK_SIZE = 16 * 1024 - 64;
const STORAGE_CAP = 5 * 1024 ** 3;
// A file changed this close to a save, by its timestamps, could change again within the same
// timestamp (FAT keeps them to 2 s, Linux to a clock tick), so its fingerprint isn't kept and the
// next save reads it again.
const SETTLED_AFTER_NS = BigInt( 2e9 );
// Automatic checkpoints are deleted this long after they were saved or last served a save.
const RETENTION_DAYS = 30;
// How long a save, a delete or a restore waits for another one on the same site.
const BUSY_TIMEOUT_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const SCHEMA = `
	PRAGMA page_size = 65536;
	PRAGMA auto_vacuum = FULL;
	CREATE TABLE IF NOT EXISTS checkpoints (
		seq INTEGER PRIMARY KEY,
		id TEXT NOT NULL UNIQUE,
		created_at TEXT NOT NULL,
		origin TEXT NOT NULL,
		-- When it last served a save that found nothing changed since it.
		served_at TEXT
	);
	CREATE TABLE IF NOT EXISTS versions (
		id INTEGER PRIMARY KEY,
		path TEXT NOT NULL,
		kind TEXT NOT NULL,
		mode INTEGER NOT NULL,
		target TEXT,
		hash BLOB,
		-- The file's ino, size, mtime and ctime when it last had this content, so a save that finds
		-- them unchanged doesn't read it. Null when it wasn't settled.
		fingerprint TEXT,
		held_from INTEGER NOT NULL,
		held_until INTEGER
	);
	CREATE TABLE IF NOT EXISTS chunks (
		id INTEGER PRIMARY KEY,
		hash BLOB NOT NULL UNIQUE,
		compressed INTEGER NOT NULL,
		data BLOB NOT NULL
	);
	CREATE TABLE IF NOT EXISTS version_chunks (
		version_id INTEGER NOT NULL REFERENCES versions ( id ) ON DELETE CASCADE,
		position INTEGER NOT NULL,
		chunk_id INTEGER NOT NULL,
		PRIMARY KEY ( version_id, position )
	) WITHOUT ROWID;
	CREATE INDEX IF NOT EXISTS version_chunks_by_chunk ON version_chunks ( chunk_id );
`;

type Kind = 'file' | 'folder' | 'symlink';

// A path in the site folder as it is now.
interface Entry {
	path: string;
	kind: Kind;
	mode: number;
	target?: string;
	// Where a file's content is read from: the file, or the database's copy.
	source?: string;
	// The file's fingerprint, but the database's, which a save always reads from its copy.
	fingerprint?: string;
	settled?: boolean;
}

interface Version {
	id: number;
	path: string;
	kind: Kind;
	mode: number;
	target: string | null;
	hash: Uint8Array | null;
	fingerprint: string | null;
	held_until: number | null;
}

interface CheckpointRow {
	seq: number;
	id: string;
	created_at: string;
	origin: string;
}

function storeFolder( siteId: string ): string {
	return path.join( getCheckpointsDirectory(), siteId );
}

function storeFile( siteId: string ): string {
	return path.join( storeFolder( siteId ), STORE_FILE );
}

async function openStore( siteId: string ): Promise< DatabaseSync > {
	fs.mkdirSync( storeFolder( siteId ), { recursive: true } );
	const { DatabaseSync } = await import( 'node:sqlite' );
	const db = new DatabaseSync( storeFile( siteId ), { timeout: BUSY_TIMEOUT_MS } );
	try {
		db.exec( SCHEMA );
		db.exec( 'PRAGMA foreign_keys = ON' );
		await addFingerprintColumn( db );
	} catch ( error ) {
		db.close();
		throw error;
	}
	return db;
}

// Stores saved before fingerprints have versions without them, which a save reads in full.
async function addFingerprintColumn( db: DatabaseSync ): Promise< void > {
	const hasColumn = () =>
		db
			.prepare( 'SELECT 1 FROM pragma_table_info( ? ) WHERE name = ?' )
			.get( 'versions', 'fingerprint' ) !== undefined;
	if ( ! hasColumn() ) {
		await inTransaction( db, () => {
			if ( ! hasColumn() ) {
				db.exec( 'ALTER TABLE versions ADD COLUMN fingerprint TEXT' );
			}
		} );
	}
}

/** Runs `fn` with the site's store, or returns `empty` without creating one when it has none. */
async function withExistingStore< T >(
	siteId: string,
	empty: T,
	fn: ( db: DatabaseSync ) => T | Promise< T >
): Promise< T > {
	if ( ! fs.existsSync( storeFile( siteId ) ) ) {
		return empty;
	}
	const db = await openStore( siteId );
	try {
		return await fn( db );
	} finally {
		db.close();
	}
}

async function inTransaction< T >( db: DatabaseSync, fn: () => T | Promise< T > ): Promise< T > {
	// Immediate, so a second save on the site waits here instead of failing at its first write.
	db.exec( 'BEGIN IMMEDIATE' );
	try {
		const result = await fn();
		db.exec( 'COMMIT' );
		return result;
	} catch ( error ) {
		db.exec( 'ROLLBACK' );
		throw error;
	}
}

function mysqlNotSupportedError(): LoggerError {
	return new LoggerError(
		__( 'Checkpoints aren’t supported for MySQL sites yet.' ),
		undefined,
		'checkpoints_mysql'
	);
}

/** A site Studio skips SQLite setup for runs on MySQL, which checkpoints don't support yet. */
export function assertCheckpointsSupported( site: Pick< ConfigSite, 'path' > ): void {
	if ( ! needsSqliteSetup( site.path ) ) {
		throw mysqlNotSupportedError();
	}
}

/**
 * Whether Studio saves checkpoints of the site before a prompt, a pull or an import: the app's
 * setting, which is on by default. Never for a MySQL site.
 */
export async function hasAutomaticCheckpoints( site: ConfigSite ): Promise< boolean > {
	const { preferences } = await readConfig();
	return ( preferences.checkpointsEnabled ?? true ) && needsSqliteSetup( site.path );
}

function listFolder( root: string, databaseCopy: string | undefined ): Entry[] {
	const settledBefore = BigInt( Date.now() ) * BigInt( 1e6 ) - SETTLED_AFTER_NS;
	const entries: Entry[] = [];
	const visit = ( folder: string ) => {
		for ( const name of fs.readdirSync( path.join( root, folder ) ) ) {
			const relativePath = folder ? `${ folder }/${ name }` : name;
			const absolutePath = path.join( root, relativePath );
			const stat = fs.lstatSync( absolutePath, { bigint: true } );
			if ( stat.isSymbolicLink() ) {
				entries.push( {
					path: relativePath,
					kind: 'symlink',
					mode: 0,
					target: fs.readlinkSync( absolutePath ),
				} );
			} else if ( stat.isDirectory() ) {
				entries.push( { path: relativePath, kind: 'folder', mode: Number( stat.mode ) & 0o7777 } );
				visit( relativePath );
			} else if ( stat.isFile() && ! DATABASE_COMPANIONS.includes( relativePath ) ) {
				const isDatabase = relativePath === DATABASE_PATH;
				entries.push( {
					path: relativePath,
					kind: 'file',
					mode: Number( stat.mode ) & 0o7777,
					source: isDatabase ? databaseCopy : absolutePath,
					...( ! isDatabase && {
						fingerprint: `${ stat.ino }:${ stat.size }:${ stat.mtimeNs }:${ stat.ctimeNs }`,
						settled: stat.mtimeNs < settledBefore && stat.ctimeNs < settledBefore,
					} ),
				} );
			}
		}
	};
	visit( '' );
	return entries;
}

function* readChunks( file: string ): Generator< Buffer > {
	const handle = fs.openSync( file, 'r' );
	try {
		const buffer = Buffer.alloc( CHUNK_SIZE );
		for (;;) {
			const bytesRead = fs.readSync( handle, buffer, 0, CHUNK_SIZE, null );
			if ( bytesRead === 0 ) {
				return;
			}
			yield buffer.subarray( 0, bytesRead );
		}
	} finally {
		fs.closeSync( handle );
	}
}

function isSameVersion( entry: Entry, hash: Buffer | null, version: Version ): boolean {
	return (
		entry.kind === version.kind &&
		entry.mode === version.mode &&
		( entry.target ?? null ) === version.target &&
		( hash === null || ( version.hash !== null && hash.equals( version.hash ) ) )
	);
}

function versionsHeldBy( db: DatabaseSync, seq: number ): Map< string, Version > {
	const rows = db
		.prepare(
			`SELECT id, path, kind, mode, target, hash, fingerprint, held_until FROM versions
			WHERE held_from <= ? AND ( held_until IS NULL OR held_until > ? )`
		)
		.all( seq, seq ) as unknown as Version[];
	return new Map( rows.map( ( row ) => [ row.path, row ] ) );
}

function latestSeq( db: DatabaseSync ): number | undefined {
	const row = db.prepare( 'SELECT MAX( seq ) AS seq FROM checkpoints' ).get() as {
		seq: number | null;
	};
	return row.seq ?? undefined;
}

// Copies the site's database with SQLite's backup API, which reads a consistent state while the
// site keeps writing to it.
async function copyDatabase( sitePath: string, destination: string ): Promise< boolean > {
	const database = path.join( sitePath, DATABASE_PATH );
	if ( ! fs.existsSync( database ) ) {
		return false;
	}
	const { DatabaseSync, backup } = await import( 'node:sqlite' );
	const source = new DatabaseSync( database, { readOnly: true, timeout: 5000 } );
	try {
		fs.rmSync( destination, { force: true } );
		// All pages in one step: a step that another connection's write interrupts starts over.
		await backup( source, destination, { rate: 2 ** 31 - 1 } );
	} finally {
		source.close();
	}
	return true;
}

interface FileContent {
	hash: Buffer;
	// Unset for a file whose fingerprint matched, which wasn't read.
	chunkIds?: number[];
}

/**
 * Reads a file once, storing the chunks the store doesn't hold yet. Returns the file's hash and
 * its chunks in order, so what is stored always matches the hash.
 */
function chunkStore( db: DatabaseSync ): ( entry: Entry ) => FileContent {
	const findChunk = db.prepare( 'SELECT id FROM chunks WHERE hash = ?' );
	const insertChunk = db.prepare(
		'INSERT INTO chunks ( hash, compressed, data ) VALUES ( ?, ?, ? ) RETURNING id'
	);
	return ( entry ) => {
		const skipCompression = isAlreadyCompressedFile( entry.path );
		const fileHash = createHash( 'sha256' );
		const chunkIds: number[] = [];
		for ( const chunk of readChunks( entry.source! ) ) {
			fileHash.update( chunk );
			const hash = createHash( 'sha256' ).update( chunk ).digest();
			let chunkId = ( findChunk.get( hash ) as { id: number } | undefined )?.id;
			if ( chunkId === undefined ) {
				const compressed = skipCompression ? undefined : deflateRawSync( chunk );
				const isSmaller = compressed !== undefined && compressed.length < chunk.length;
				chunkId = (
					insertChunk.get( hash, isSmaller ? 1 : 0, isSmaller ? compressed : chunk ) as {
						id: number;
					}
				 ).id;
			}
			chunkIds.push( chunkId );
		}
		return { hash: fileHash.digest(), chunkIds };
	};
}

/**
 * Writes the folder's current state as a new checkpoint, storing only what changed since the
 * latest. When nothing changed, an automatic save adds nothing: the latest serves instead and
 * records when. A manual save always adds one, which then holds no data of its own. Returns the
 * checkpoint that holds the folder now.
 */
async function addCheckpoint(
	db: DatabaseSync,
	site: StoreSite,
	origin: CheckpointOrigin
): Promise< number > {
	const databaseCopy = path.join( storeFolder( site.id ), 'database-copy.sqlite' );
	try {
		const hasDatabase = await copyDatabase( site.path, databaseCopy );
		const entries = listFolder( site.path, hasDatabase ? databaseCopy : undefined );
		const previous = latestSeq( db );
		const held: Map< string, Version > =
			previous === undefined ? new Map() : versionsHeldBy( db, previous );
		const storeChunks = chunkStore( db );
		const keepFingerprint = db.prepare( 'UPDATE versions SET fingerprint = ? WHERE id = ?' );
		const contents = entries.map( ( entry ): FileContent | null => {
			if ( entry.kind !== 'file' ) {
				return null;
			}
			const version = held.get( entry.path );
			if (
				entry.fingerprint !== undefined &&
				version?.fingerprint === entry.fingerprint &&
				version.kind === 'file' &&
				version.mode === entry.mode
			) {
				return { hash: Buffer.from( version.hash! ) };
			}
			const content = storeChunks( entry );
			if (
				entry.settled &&
				version &&
				version.fingerprint !== entry.fingerprint &&
				isSameVersion( entry, content.hash, version )
			) {
				keepFingerprint.run( entry.fingerprint!, version.id );
			}
			return content;
		} );

		const unchanged =
			origin.kind !== 'manual' &&
			previous !== undefined &&
			entries.length === held.size &&
			entries.every( ( entry, index ) => {
				const version = held.get( entry.path );
				return (
					version !== undefined && isSameVersion( entry, contents[ index ]?.hash ?? null, version )
				);
			} );
		if ( unchanged ) {
			db.prepare( 'UPDATE checkpoints SET served_at = ? WHERE seq = ?' ).run(
				new Date().toISOString(),
				previous
			);
			return previous;
		}

		const { seq } = db
			.prepare(
				'INSERT INTO checkpoints ( id, created_at, origin ) VALUES ( ?, ?, ? ) RETURNING seq'
			)
			.get(
				randomBytes( 4 ).toString( 'hex' ),
				new Date().toISOString(),
				JSON.stringify( origin )
			) as { seq: number };

		const endVersion = db.prepare( 'UPDATE versions SET held_until = ? WHERE id = ?' );
		const keepVersion = db.prepare( 'UPDATE versions SET held_until = NULL WHERE id = ?' );
		const insertVersion = db.prepare(
			`INSERT INTO versions ( path, kind, mode, target, hash, fingerprint, held_from )
			VALUES ( ?, ?, ?, ?, ?, ?, ? ) RETURNING id`
		);
		const insertVersionChunk = db.prepare(
			'INSERT INTO version_chunks ( version_id, position, chunk_id ) VALUES ( ?, ?, ? )'
		);
		for ( const [ index, entry ] of entries.entries() ) {
			const content = contents[ index ];
			const hash = content?.hash ?? null;
			const version = held.get( entry.path );
			held.delete( entry.path );
			if ( version && isSameVersion( entry, hash, version ) ) {
				// A version that a deleted later checkpoint ended is held by this one too.
				if ( version.held_until !== null ) {
					keepVersion.run( version.id );
				}
				continue;
			}
			if ( version ) {
				endVersion.run( seq, version.id );
			}
			const { id } = insertVersion.get(
				entry.path,
				entry.kind,
				entry.mode,
				entry.target ?? null,
				hash,
				entry.settled ? entry.fingerprint! : null,
				seq
			) as { id: number };
			for ( const [ position, chunkId ] of content?.chunkIds?.entries() ?? [] ) {
				insertVersionChunk.run( id, position, chunkId );
			}
		}
		// What's left is gone from the folder.
		for ( const version of held.values() ) {
			endVersion.run( seq, version.id );
		}
		return seq;
	} finally {
		fs.rmSync( databaseCopy, { force: true } );
	}
}

// Drops the versions no checkpoint holds any more, and the chunks no version uses.
function dropUnheldData( db: DatabaseSync ): void {
	db.exec( `
		DELETE FROM versions WHERE NOT EXISTS (
			SELECT 1 FROM checkpoints
			WHERE seq >= versions.held_from
				AND ( versions.held_until IS NULL OR seq < versions.held_until )
		);
		DELETE FROM chunks WHERE NOT EXISTS (
			SELECT 1 FROM version_chunks WHERE chunk_id = chunks.id
		);
	` );
}

function removeCheckpoints( db: DatabaseSync, seqs: number[] ): void {
	const remove = db.prepare( 'DELETE FROM checkpoints WHERE seq = ?' );
	for ( const seq of seqs ) {
		remove.run( seq );
	}
	dropUnheldData( db );
}

function toCheckpoint( row: CheckpointRow ): Checkpoint {
	return {
		id: row.id,
		createdAt: row.created_at,
		origin: checkpointOriginSchema.parse( JSON.parse( row.origin ) ),
	};
}

const CHECKPOINT_COLUMNS = 'SELECT seq, id, created_at, origin FROM checkpoints';

function readCheckpoints( db: DatabaseSync ): Checkpoint[] {
	const rows = db
		.prepare( `${ CHECKPOINT_COLUMNS } ORDER BY seq DESC` )
		.all() as unknown as CheckpointRow[];
	return rows.map( toCheckpoint );
}

function readCheckpoint( db: DatabaseSync, seq: number ): Checkpoint {
	return toCheckpoint(
		db.prepare( `${ CHECKPOINT_COLUMNS } WHERE seq = ?` ).get( seq ) as unknown as CheckpointRow
	);
}

/** The error for a checkpoint id the site doesn't have. */
export function checkpointNotFoundError(): LoggerError {
	return new LoggerError( __( 'Checkpoint not found.' ), undefined, 'checkpoint_not_found' );
}

function findCheckpoint( db: DatabaseSync, id: string ): CheckpointRow {
	const row = db.prepare( `${ CHECKPOINT_COLUMNS } WHERE id = ?` ).get( id ) as
		| CheckpointRow
		| undefined;
	if ( ! row ) {
		throw checkpointNotFoundError();
	}
	return row;
}

/**
 * Deletes the automatic checkpoints older than the retention, counting from when each last served
 * a save if that's later than when it was saved. Then, while the store is larger than the storage
 * cap, it deletes the oldest automatic ones but the latest, which the site's latest prompt, pull,
 * import or restore goes back to. Manual checkpoints are never deleted.
 */
async function cleanUp( db: DatabaseSync, siteId: string, storageCap: number ): Promise< void > {
	const cutoff = new Date( Date.now() - RETENTION_DAYS * DAY_MS ).toISOString();
	const expired = db
		.prepare(
			`SELECT seq FROM checkpoints
			WHERE json_extract( origin, '$.kind' ) <> 'manual'
				AND COALESCE( served_at, created_at ) < ?`
		)
		.all( cutoff ) as { seq: number }[];
	if ( expired.length ) {
		await inTransaction( db, () =>
			removeCheckpoints(
				db,
				expired.map( ( row ) => row.seq )
			)
		);
	}

	const oldestCappable = db.prepare(
		`SELECT seq FROM checkpoints
		WHERE json_extract( origin, '$.kind' ) <> 'manual'
			AND seq < ( SELECT MAX( seq ) FROM checkpoints )
		ORDER BY seq LIMIT 1`
	);
	while ( fs.statSync( storeFile( siteId ) ).size > storageCap ) {
		const oldest = oldestCappable.get() as { seq: number } | undefined;
		if ( ! oldest ) {
			break;
		}
		await inTransaction( db, () => removeCheckpoints( db, [ oldest.seq ] ) );
	}
}

/**
 * Saves the site's whole folder, its database included, as a checkpoint, then cleans up the site's
 * checkpoints by age and storage cap. An automatic save on a site unchanged since its latest
 * checkpoint returns that one instead. The site keeps running: its database is copied with SQLite's
 * backup API. Two saves on one site run one after the other.
 */
export async function saveCheckpoint(
	site: StoreSite,
	origin: CheckpointOrigin,
	{ storageCap = STORAGE_CAP }: { storageCap?: number } = {}
): Promise< Checkpoint > {
	assertCheckpointsSupported( site );
	const startedAt = Date.now();
	const db = await openStore( site.id );
	let success = false;
	let reused: boolean | undefined;
	try {
		const latest = latestSeq( db );
		const seq = await inTransaction( db, () => addCheckpoint( db, site, origin ) );
		reused = seq === latest;
		await cleanUp( db, site.id, storageCap );
		success = true;
		return readCheckpoint( db, seq );
	} finally {
		db.close();
		await recordTracksEvent( TRACKS_EVENTS.CHECKPOINT_CREATE, {
			site_id: site.id,
			checkpoint_kind: origin.kind,
			success,
			reused,
			time_ms: Date.now() - startedAt,
		} );
	}
}

/**
 * Saves the "Before pull" or "Before import" checkpoint of a site the pull or import is about to
 * overwrite, unless automatic checkpoints are off or the site's latest checkpoint already holds it
 * as it is. When it can't be saved, it throws, so the caller stops before changing the site.
 */
export async function saveCheckpointBefore< T extends string >(
	site: ConfigSite,
	kind: 'pull' | 'import',
	logger: Logger< T >,
	action: T
): Promise< void > {
	if ( ! ( await hasAutomaticCheckpoints( site ) ) ) {
		return;
	}
	logger.reportStart( action, __( 'Saving a checkpoint of the site…' ) );
	try {
		await saveCheckpoint( site, { kind } );
	} catch ( error ) {
		throw new LoggerError(
			__( 'Couldn’t save a checkpoint of the site, so it was left unchanged' ),
			error,
			'checkpoint'
		);
	}
	logger.reportSuccess( __( 'Checkpoint saved' ) );
}

/** The site's checkpoints, newest first. */
export function listCheckpoints( siteId: string ): Promise< Checkpoint[] > {
	return withExistingStore( siteId, [], readCheckpoints );
}

/** Deletes the checkpoint, and the data no other checkpoint of the site holds. */
export async function deleteCheckpoint( siteId: string, id: string ): Promise< void > {
	const deleted = await withExistingStore( siteId, undefined, async ( db ) => {
		const row = findCheckpoint( db, id );
		await inTransaction( db, () => removeCheckpoints( db, [ row.seq ] ) );
		return toCheckpoint( row );
	} );
	if ( ! deleted ) {
		throw checkpointNotFoundError();
	}
	await recordTracksEvent( TRACKS_EVENTS.CHECKPOINT_DELETE, {
		site_id: siteId,
		all: false,
		checkpoint_kind: deleted.origin.kind,
	} );
}

/** Deletes every checkpoint of the site, manual ones included, after a save that is running. */
export async function deleteAllCheckpoints( siteId: string ): Promise< void > {
	await withExistingStore( siteId, undefined, ( db ) =>
		inTransaction( db, () => {
			db.exec( 'DELETE FROM checkpoints' );
			dropUnheldData( db );
		} )
	);
	await recordTracksEvent( TRACKS_EVENTS.CHECKPOINT_DELETE, { site_id: siteId, all: true } );
}

/** Removes the store of a site that is being deleted. */
export function removeStore( siteId: string ): void {
	fs.rmSync( storeFolder( siteId ), { recursive: true, force: true } );
}

function writeFileVersion( db: DatabaseSync, version: Version, file: string ): void {
	const handle = fs.openSync( file, 'w' );
	try {
		const chunks = db
			.prepare(
				`SELECT chunks.compressed, chunks.data FROM version_chunks
				JOIN chunks ON chunks.id = version_chunks.chunk_id
				WHERE version_chunks.version_id = ? ORDER BY version_chunks.position`
			)
			.iterate( version.id ) as Iterable< { compressed: number; data: Uint8Array } >;
		for ( const { compressed, data } of chunks ) {
			fs.writeSync( handle, compressed ? inflateRawSync( data ) : data );
		}
	} finally {
		fs.closeSync( handle );
	}
	fs.chmodSync( file, version.mode );
}

/**
 * Makes the site folder hold exactly what the checkpoint holds, after saving the folder as it is
 * as a "Before restore" checkpoint, which this returns. When the folder is unchanged since the
 * latest checkpoint, it returns that one instead. The caller stops the site first: the database is
 * written back whole.
 */
export async function restoreCheckpoint( site: StoreSite, id: string ): Promise< Checkpoint > {
	assertCheckpointsSupported( site );
	const startedAt = Date.now();
	const db = await openStore( site.id );
	let target: Checkpoint | undefined;
	let success = false;
	try {
		const row = findCheckpoint( db, id );
		target = toCheckpoint( row );
		const undo = await inTransaction( db, () => addCheckpoint( db, site, { kind: 'restore' } ) );
		const current = versionsHeldBy( db, undo );
		const wanted = versionsHeldBy( db, row.seq );
		const absolute = ( relativePath: string ) => path.join( site.path, relativePath );
		// A folder's path sorts before the paths in it.
		const byPath = ( versions: Map< string, Version > ) =>
			[ ...versions ].sort( ( [ a ], [ b ] ) => ( a < b ? -1 : 1 ) );

		// Deepest first, so a folder goes after what it held.
		for ( const [ relativePath, version ] of byPath( current ).reverse() ) {
			if ( wanted.get( relativePath )?.kind !== version.kind ) {
				fs.rmSync( absolute( relativePath ), { recursive: true, force: true } );
			}
		}
		for ( const companion of DATABASE_COMPANIONS ) {
			fs.rmSync( absolute( companion ), { force: true } );
		}
		for ( const [ relativePath, version ] of byPath( wanted ) ) {
			// The database file on disk may lack what its copy took from the database's companions.
			if ( current.get( relativePath )?.id === version.id && relativePath !== DATABASE_PATH ) {
				continue;
			}
			const file = absolute( relativePath );
			if ( version.kind === 'folder' ) {
				fs.mkdirSync( file, { recursive: true } );
				fs.chmodSync( file, version.mode );
			} else if ( version.kind === 'symlink' ) {
				fs.rmSync( file, { force: true } );
				fs.symlinkSync( version.target!, file );
			} else {
				writeFileVersion( db, version, file );
			}
		}
		await cleanUp( db, site.id, STORAGE_CAP );
		success = true;
		return readCheckpoint( db, undo );
	} finally {
		db.close();
		await recordTracksEvent( TRACKS_EVENTS.CHECKPOINT_RESTORE, {
			site_id: site.id,
			checkpoint_kind: target?.origin.kind,
			age_ms: target && startedAt - Date.parse( target.createdAt ),
			success,
			time_ms: Date.now() - startedAt,
		} );
	}
}
