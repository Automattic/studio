/**
 * Incremental snapshots of a folder in one SQLite file.
 *
 * The file keeps every version of every path in the folder, each held by a range of snapshots:
 * from the first that has it up to the first that no longer does (open while the latest one has
 * it). File contents are stored once per chunk, keyed by hash. A save compares the folder with what
 * the latest snapshot holds and stores only what changed, without reading the files whose
 * fingerprint is unchanged. Deleting a snapshot drops the versions and chunks no other snapshot
 * holds, and the file shrinks by them.
 *
 * Everything in the folder is a file, a folder or a symlink: a file that something writes to while
 * it's saved needs the source's `stable` hold to be read consistently.
 */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { isExcluded, isVanished, listFolder, type Entry, type Kind } from './folder';
import type { DatabaseSync } from 'node:sqlite';

export interface Snapshot< M > {
	id: string;
	// ISO 8601, when it was saved.
	createdAt: string;
	// When a save that found nothing changed last returned it instead of adding one.
	usedAt: string | null;
	metadata: M;
}

export interface Source {
	folder: string;
	// Paths relative to the folder, left out: not saved, and left as they are on restore. A folder
	// leaves out everything in it.
	exclude?: readonly string[];
	// Called once the folder has been read, to stop it changing while the save reads again what
	// changed meanwhile. Returns the function that lets it change again.
	stable?: () => ( () => void ) | Promise< () => void >;
}

export interface SnapshotStore< M > extends Disposable {
	/**
	 * Saves the folder, storing only what changed since the latest snapshot. When nothing changed,
	 * it returns the latest snapshot instead, unless `addIfUnchanged`. Two saves on one store run
	 * one after the other.
	 */
	save(
		source: Source,
		options: { metadata: M; addIfUnchanged?: boolean }
	): Promise< { snapshot: Snapshot< M >; reused: boolean } >;
	/**
	 * Makes the folder hold exactly what the snapshot holds, after saving it as it is, as `save`
	 * does. Returns that snapshot, which undoes the restore. Nothing may write to the folder meanwhile.
	 */
	restore( id: string, source: Source, options: { metadata: M } ): Promise< Snapshot< M > >;
	/** Newest first. */
	list(): Snapshot< M >[];
	/** Deletes the snapshots, and the data no other snapshot holds. */
	delete( ids: readonly string[] ): void;
	/** Deletes every snapshot, after a save that is running. */
	deleteAll(): void;
	sizeOnDisk(): number;
}

export class SnapshotNotFoundError extends Error {
	constructor( id: string ) {
		super( `Snapshot ${ id } not found` );
		this.name = 'SnapshotNotFoundError';
	}
}

// Small enough that a few changed rows change a few chunks of a database, large enough that the
// list of a large file's chunks stays small. Four chunks that don't compress, with their row
// headers, fill one of the store's 64 KB pages; a full 16 KB would fit only three, and smaller
// pages would spill every chunk into partly used overflow pages.
const CHUNK_SIZE = 16 * 1024 - 64;
// How long a save, a delete or a restore waits for another one on the same store.
const BUSY_TIMEOUT_MS = 5 * 60 * 1000;

// The tables keep the names the store had when it held checkpoints only, which older builds read.
const SCHEMA = `
	PRAGMA page_size = 65536;
	PRAGMA auto_vacuum = FULL;
	CREATE TABLE IF NOT EXISTS checkpoints (
		seq INTEGER PRIMARY KEY,
		id TEXT NOT NULL UNIQUE,
		created_at TEXT NOT NULL,
		-- The snapshot's metadata, as JSON.
		origin TEXT NOT NULL,
		served_at TEXT
	);
	CREATE TABLE IF NOT EXISTS versions (
		id INTEGER PRIMARY KEY,
		path TEXT NOT NULL,
		kind TEXT NOT NULL,
		mode INTEGER NOT NULL,
		target TEXT,
		hash BLOB,
		-- The file's fingerprint when it last had this content, if it was settled.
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

const SNAPSHOT_COLUMNS = 'SELECT seq, id, created_at, origin, served_at FROM checkpoints';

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

interface SnapshotRow {
	seq: number;
	id: string;
	created_at: string;
	origin: string;
	served_at: string | null;
}

interface FileContent {
	hash: Buffer;
	// Unset for a file whose fingerprint matched, which wasn't read.
	chunkIds?: number[];
}

// The folder as one pass read it.
type Pass = Map< string, { entry: Entry; content: FileContent | null } >;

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

class Store< M > implements SnapshotStore< M > {
	constructor(
		private readonly db: DatabaseSync,
		private readonly file: string,
		private readonly parseMetadata: ( value: unknown ) => M
	) {}

	async save(
		source: Source,
		{ metadata, addIfUnchanged = false }: { metadata: M; addIfUnchanged?: boolean }
	) {
		const latest = this.latestSeq();
		const seq = await this.inTransaction( () =>
			this.addSnapshot( source, metadata, addIfUnchanged )
		);
		return { snapshot: this.read( seq ), reused: seq === latest };
	}

	async restore( id: string, source: Source, { metadata }: { metadata: M } ) {
		const row = this.find( id );
		const undo = await this.inTransaction( () => this.addSnapshot( source, metadata, false ) );
		const exclude = source.exclude ?? [];
		const current = this.versionsHeldBy( undo );
		const wanted = this.versionsHeldBy( row.seq );
		for ( const relativePath of wanted.keys() ) {
			if ( isExcluded( relativePath, exclude ) ) {
				wanted.delete( relativePath );
			}
		}
		const absolute = ( relativePath: string ) => path.join( source.folder, relativePath );
		// A folder's path sorts before the paths in it.
		const byPath = ( versions: Map< string, Version > ) =>
			[ ...versions ].sort( ( [ a ], [ b ] ) => ( a < b ? -1 : 1 ) );

		// Deepest first, so a folder goes after what it held.
		for ( const [ relativePath, version ] of byPath( current ).reverse() ) {
			if ( wanted.get( relativePath )?.kind !== version.kind ) {
				fs.rmSync( absolute( relativePath ), { recursive: true, force: true } );
			}
		}
		for ( const [ relativePath, version ] of byPath( wanted ) ) {
			if ( current.get( relativePath )?.id === version.id ) {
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
				writeFileVersion( this.db, version, file );
			}
		}
		return this.read( undo );
	}

	list() {
		const rows = this.db
			.prepare( `${ SNAPSHOT_COLUMNS } ORDER BY seq DESC` )
			.all() as unknown as SnapshotRow[];
		return rows.map( ( row ) => this.toSnapshot( row ) );
	}

	delete( ids: readonly string[] ) {
		const seqs = ids.map( ( id ) => this.find( id ).seq );
		this.inTransactionSync( () => {
			const remove = this.db.prepare( 'DELETE FROM checkpoints WHERE seq = ?' );
			for ( const seq of seqs ) {
				remove.run( seq );
			}
			this.dropUnheldData();
		} );
	}

	deleteAll() {
		this.inTransactionSync( () => {
			this.db.exec( 'DELETE FROM checkpoints' );
			this.dropUnheldData();
		} );
	}

	sizeOnDisk() {
		return fs.statSync( this.file ).size;
	}

	[ Symbol.dispose ]() {
		this.db.close();
	}

	private toSnapshot( row: SnapshotRow ): Snapshot< M > {
		return {
			id: row.id,
			createdAt: row.created_at,
			usedAt: row.served_at,
			metadata: this.parseMetadata( JSON.parse( row.origin ) ),
		};
	}

	private read( seq: number ): Snapshot< M > {
		return this.toSnapshot(
			this.db.prepare( `${ SNAPSHOT_COLUMNS } WHERE seq = ?` ).get( seq ) as unknown as SnapshotRow
		);
	}

	private find( id: string ): SnapshotRow {
		const row = this.db.prepare( `${ SNAPSHOT_COLUMNS } WHERE id = ?` ).get( id ) as
			| SnapshotRow
			| undefined;
		if ( ! row ) {
			throw new SnapshotNotFoundError( id );
		}
		return row;
	}

	private latestSeq(): number | undefined {
		const row = this.db.prepare( 'SELECT MAX( seq ) AS seq FROM checkpoints' ).get() as {
			seq: number | null;
		};
		return row.seq ?? undefined;
	}

	private versionsHeldBy( seq: number ): Map< string, Version > {
		const rows = this.db
			.prepare(
				`SELECT id, path, kind, mode, target, hash, fingerprint, held_until FROM versions
				WHERE held_from <= ? AND ( held_until IS NULL OR held_until > ? )`
			)
			.all( seq, seq ) as unknown as Version[];
		return new Map( rows.map( ( row ) => [ row.path, row ] ) );
	}

	// Immediate, so a second save waits at its start instead of failing at its first write.
	private async inTransaction< T >( fn: () => Promise< T > ): Promise< T > {
		this.db.exec( 'BEGIN IMMEDIATE' );
		try {
			const result = await fn();
			this.db.exec( 'COMMIT' );
			return result;
		} catch ( error ) {
			this.db.exec( 'ROLLBACK' );
			throw error;
		}
	}

	private inTransactionSync( fn: () => void ): void {
		this.db.exec( 'BEGIN IMMEDIATE' );
		try {
			fn();
			this.db.exec( 'COMMIT' );
		} catch ( error ) {
			this.db.exec( 'ROLLBACK' );
			throw error;
		}
	}

	// Drops the versions no snapshot holds any more, and the chunks no version uses.
	private dropUnheldData(): void {
		this.db.exec( `
			DELETE FROM versions WHERE NOT EXISTS (
				SELECT 1 FROM checkpoints
				WHERE seq >= versions.held_from
					AND ( versions.held_until IS NULL OR seq < versions.held_until )
			);
			-- The unary + keeps SQLite from scanning the BLOB table in rowid order.
			-- It can read the IDs from the much smaller hash index instead.
			DELETE FROM chunks WHERE id IN (
				SELECT +id FROM chunks
				EXCEPT SELECT chunk_id FROM version_chunks
			);
		` );
	}

	/**
	 * Reads a file once, storing the chunks the store doesn't hold yet. Returns the file's hash and
	 * its chunks in order, so what is stored always matches the hash. A file whose first new chunk
	 * doesn't compress, such as an image, is stored uncompressed.
	 */
	private chunkStore(): ( file: string ) => FileContent {
		const findChunk = this.db.prepare( 'SELECT id FROM chunks WHERE hash = ?' );
		const insertChunk = this.db.prepare(
			'INSERT INTO chunks ( hash, compressed, data ) VALUES ( ?, ?, ? ) RETURNING id'
		);
		return ( file ) => {
			let compresses: boolean | undefined;
			const fileHash = createHash( 'sha256' );
			const chunkIds: number[] = [];
			for ( const chunk of readChunks( file ) ) {
				fileHash.update( chunk );
				const hash = createHash( 'sha256' ).update( chunk ).digest();
				let chunkId = ( findChunk.get( hash ) as { id: number } | undefined )?.id;
				if ( chunkId === undefined ) {
					const compressed = compresses === false ? undefined : deflateRawSync( chunk );
					const isSmaller = compressed !== undefined && compressed.length < chunk.length;
					compresses ??= isSmaller;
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
	 * Lists and reads the folder. A file whose fingerprint matches its version in the latest
	 * snapshot, or a settled one an earlier pass read, isn't read again. A file deleted after it was
	 * listed and before it was opened is left out, as if it had been deleted before the listing.
	 */
	private readFolder( source: Source, held: Map< string, Version >, earlier: Pass ): Pass {
		const storeChunks = this.chunkStore();
		const pass: Pass = new Map();
		for ( const entry of listFolder( source.folder, source.exclude ?? [] ) ) {
			let content: FileContent | null = null;
			if ( entry.kind === 'file' ) {
				const version = held.get( entry.path );
				const read = earlier.get( entry.path );
				if (
					version?.kind === 'file' &&
					version.fingerprint === entry.fingerprint &&
					version.mode === entry.mode
				) {
					content = { hash: Buffer.from( version.hash! ) };
				} else if ( read?.entry.storable && read.entry.storable === entry.fingerprint ) {
					content = read.content;
				} else {
					try {
						content = storeChunks( path.join( source.folder, entry.path ) );
					} catch ( error ) {
						if ( isVanished( error ) ) {
							continue;
						}
						throw error;
					}
				}
			}
			pass.set( entry.path, { entry, content } );
		}
		return pass;
	}

	/**
	 * Writes the folder's current state as a new snapshot, storing only what changed since the
	 * latest. When nothing changed, the latest serves instead and records when, unless
	 * `addIfUnchanged`; such a snapshot holds no data of its own. Returns the snapshot that holds
	 * the folder now.
	 */
	private async addSnapshot(
		source: Source,
		metadata: M,
		addIfUnchanged: boolean
	): Promise< number > {
		const previous = this.latestSeq();
		const held =
			previous === undefined ? new Map< string, Version >() : this.versionsHeldBy( previous );
		let pass: Pass;
		if ( source.stable ) {
			const earlier = this.readFolder( source, held, new Map() );
			const release = await source.stable();
			try {
				pass = this.readFolder( source, held, earlier );
			} finally {
				release();
			}
		} else {
			pass = this.readFolder( source, held, new Map() );
		}

		const keepFingerprint = this.db.prepare( 'UPDATE versions SET fingerprint = ? WHERE id = ?' );
		for ( const { entry, content } of pass.values() ) {
			const version = held.get( entry.path );
			if (
				entry.storable &&
				version &&
				version.fingerprint !== entry.storable &&
				isSameVersion( entry, content!.hash, version )
			) {
				keepFingerprint.run( entry.storable, version.id );
			}
		}

		const unchanged =
			! addIfUnchanged &&
			previous !== undefined &&
			pass.size === held.size &&
			[ ...pass.values() ].every( ( { entry, content } ) => {
				const version = held.get( entry.path );
				return version !== undefined && isSameVersion( entry, content?.hash ?? null, version );
			} );
		if ( unchanged ) {
			this.db
				.prepare( 'UPDATE checkpoints SET served_at = ? WHERE seq = ?' )
				.run( new Date().toISOString(), previous );
			return previous;
		}

		const { seq } = this.db
			.prepare(
				'INSERT INTO checkpoints ( id, created_at, origin ) VALUES ( ?, ?, ? ) RETURNING seq'
			)
			.get(
				randomBytes( 4 ).toString( 'hex' ),
				new Date().toISOString(),
				JSON.stringify( metadata )
			) as { seq: number };

		const endVersion = this.db.prepare( 'UPDATE versions SET held_until = ? WHERE id = ?' );
		const keepVersion = this.db.prepare( 'UPDATE versions SET held_until = NULL WHERE id = ?' );
		const insertVersion = this.db.prepare(
			`INSERT INTO versions ( path, kind, mode, target, hash, fingerprint, held_from )
			VALUES ( ?, ?, ?, ?, ?, ?, ? ) RETURNING id`
		);
		const insertVersionChunk = this.db.prepare(
			'INSERT INTO version_chunks ( version_id, position, chunk_id ) VALUES ( ?, ?, ? )'
		);
		for ( const { entry, content } of pass.values() ) {
			const hash = content?.hash ?? null;
			const version = held.get( entry.path );
			held.delete( entry.path );
			if ( version && isSameVersion( entry, hash, version ) ) {
				// A version that a deleted later snapshot ended is held by this one too.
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
				entry.storable ?? null,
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
	}
}

// Stores saved before fingerprints have versions without them, which a save reads in full.
function addFingerprintColumn( db: DatabaseSync ): void {
	const hasColumn = () =>
		db
			.prepare( 'SELECT 1 FROM pragma_table_info( ? ) WHERE name = ?' )
			.get( 'versions', 'fingerprint' ) !== undefined;
	if ( hasColumn() ) {
		return;
	}
	db.exec( 'BEGIN IMMEDIATE' );
	try {
		if ( ! hasColumn() ) {
			db.exec( 'ALTER TABLE versions ADD COLUMN fingerprint TEXT' );
		}
		db.exec( 'COMMIT' );
	} catch ( error ) {
		db.exec( 'ROLLBACK' );
		throw error;
	}
}

/**
 * Opens the store in `file`, creating it if it doesn't exist. `parseMetadata` checks each
 * snapshot's metadata as it's read.
 */
export async function openSnapshotStore< M >(
	file: string,
	{ parseMetadata }: { parseMetadata: ( value: unknown ) => M }
): Promise< SnapshotStore< M > > {
	fs.mkdirSync( path.dirname( file ), { recursive: true } );
	const { DatabaseSync } = await import( 'node:sqlite' );
	const db = new DatabaseSync( file, { timeout: BUSY_TIMEOUT_MS } );
	try {
		db.exec( SCHEMA );
		db.exec( 'PRAGMA foreign_keys = ON' );
		addFingerprintColumn( db );
	} catch ( error ) {
		db.close();
		throw error;
	}
	return new Store( db, file, parseMetadata );
}
