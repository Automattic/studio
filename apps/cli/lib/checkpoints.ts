/**
 * Each site's checkpoints: snapshots of its folder, database included, in one store in Studio's
 * config folder, outside the site, so nothing of them ends up in the site's files, exports or
 * pushes. This module holds what makes them checkpoints: when they're saved, how long they're kept
 * and how the site's database is read while the site runs. The store is `@studio/snapshots`.
 *
 * It holds no site operation: its callers hold the one they need.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readConfig } from '@studio/common/lib/config/store';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import {
	checkpointOriginSchema,
	type Checkpoint,
	type CheckpointOrigin,
} from '@studio/common/sites/checkpoints';
import {
	openSnapshotStore,
	SnapshotNotFoundError,
	type Snapshot,
	type SnapshotStore,
	type Source,
} from '@studio/snapshots';
import { __ } from '@wordpress/i18n';
import { LoggerError } from 'cli/lib/logger-error';
import { needsSqliteSetup } from 'cli/lib/sqlite-integration';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import type { ConfigSite } from '@studio/common/lib/config/schema';
import type { Logger } from 'cli/logger';

type StoreSite = Pick< ConfigSite, 'id' | 'path' >;

const STORE_FILE = 'checkpoints.sqlite';
const DATABASE_PATH = 'wp-content/database/.ht.sqlite';
// SQLite rebuilds it from the database and its write-ahead log.
const DATABASE_INDEX = `${ DATABASE_PATH }-shm`;
const STORAGE_CAP = 5 * 1024 ** 3;
// Automatic checkpoints are deleted this long after they were saved or last served a save.
const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function storeFolder( siteId: string ): string {
	return path.join( getCheckpointsDirectory(), siteId );
}

function storeFile( siteId: string ): string {
	return path.join( storeFolder( siteId ), STORE_FILE );
}

function openStore( siteId: string ): Promise< SnapshotStore< CheckpointOrigin > > {
	return openSnapshotStore( storeFile( siteId ), { parseMetadata: checkpointOriginSchema.parse } );
}

/**
 * Stops the site writing to its database until the returned function is called, so its database
 * and write-ahead log can be read as plain files. The site's reads go on, and its writes wait.
 */
async function lockDatabase( sitePath: string ): Promise< () => void > {
	const database = path.join( sitePath, DATABASE_PATH );
	if ( ! fs.existsSync( database ) ) {
		return () => {};
	}
	const { DatabaseSync } = await import( 'node:sqlite' );
	// The last connection to close merges the write-ahead log into the database, unless it's
	// read-only: this one closes last, so the files stay as the save read them.
	const reader = new DatabaseSync( database, { readOnly: true, timeout: 5000 } );
	const writer = new DatabaseSync( database, { timeout: 5000 } );
	const close = () => {
		writer.close();
		reader.close();
	};
	try {
		reader.prepare( 'SELECT 1 FROM sqlite_master LIMIT 1' ).get();
		writer.exec( 'BEGIN IMMEDIATE' );
	} catch ( error ) {
		close();
		throw error;
	}
	return () => {
		writer.exec( 'ROLLBACK' );
		close();
	};
}

function siteSource( site: StoreSite ): Source {
	return {
		folder: site.path,
		exclude: [ DATABASE_INDEX ],
		stable: () => lockDatabase( site.path ),
	};
}

function toCheckpoint( snapshot: Snapshot< CheckpointOrigin > ): Checkpoint {
	return { id: snapshot.id, createdAt: snapshot.createdAt, origin: snapshot.metadata };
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
 * Whether Studio saves checkpoints of the site before a prompt, a pull or an import: on unless the
 * user switched them off for every site or for this one. Never for a MySQL site.
 */
export async function hasAutomaticCheckpoints( site: ConfigSite ): Promise< boolean > {
	const { preferences } = await readConfig();
	return (
		( preferences.checkpointsEnabled ?? true ) &&
		site.checkpointsEnabled !== false &&
		needsSqliteSetup( site.path )
	);
}

/** The error for a checkpoint id the site doesn't have. */
export function checkpointNotFoundError(): LoggerError {
	return new LoggerError( __( 'Checkpoint not found.' ), undefined, 'checkpoint_not_found' );
}

/**
 * Deletes the automatic checkpoints older than the retention, counting from when each last served
 * a save if that's later than when it was saved. Then, while the store is larger than the storage
 * cap, it deletes the oldest automatic ones but the latest, which the site's latest prompt, pull,
 * import or restore goes back to. Manual checkpoints are never deleted.
 */
function cleanUp( store: SnapshotStore< CheckpointOrigin >, storageCap: number ): void {
	const cutoff = Date.now() - RETENTION_DAYS * DAY_MS;
	const expired = store
		.list()
		.filter(
			( { metadata, createdAt, usedAt } ) =>
				metadata.kind !== 'manual' && Date.parse( usedAt ?? createdAt ) < cutoff
		);
	if ( expired.length ) {
		store.delete( expired.map( ( { id } ) => id ) );
	}
	while ( store.sizeOnDisk() > storageCap ) {
		const [ , ...older ] = store.list();
		const oldest = older.reverse().find( ( { metadata } ) => metadata.kind !== 'manual' );
		if ( ! oldest ) {
			break;
		}
		store.delete( [ oldest.id ] );
	}
}

/**
 * Saves the site's whole folder, its database included, as a checkpoint, then cleans up the site's
 * checkpoints by age and storage cap. An automatic save on a site unchanged since its latest
 * checkpoint returns that one instead. The site keeps running: its database writes wait only while
 * the save reads again what changed since it first read the folder. Two saves on one site run one
 * after the other.
 */
export async function saveCheckpoint(
	site: StoreSite,
	origin: CheckpointOrigin,
	{ storageCap = STORAGE_CAP }: { storageCap?: number } = {}
): Promise< Checkpoint > {
	assertCheckpointsSupported( site );
	const startedAt = Date.now();
	let success = false;
	let reused: boolean | undefined;
	try {
		using store = await openStore( site.id );
		const saved = await store.save( siteSource( site ), {
			metadata: origin,
			addIfUnchanged: origin.kind === 'manual',
		} );
		reused = saved.reused;
		cleanUp( store, storageCap );
		success = true;
		return toCheckpoint( saved.snapshot );
	} finally {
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
 * Returns whether a checkpoint of the site as it was is available to restore afterwards.
 */
export async function saveCheckpointBefore< T extends string >(
	site: ConfigSite,
	kind: 'pull' | 'import',
	logger: Logger< T >,
	action: T
): Promise< boolean > {
	if ( ! ( await hasAutomaticCheckpoints( site ) ) ) {
		return false;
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
	return true;
}

/** The site's checkpoints, newest first. */
export async function listCheckpoints( siteId: string ): Promise< Checkpoint[] > {
	if ( ! fs.existsSync( storeFile( siteId ) ) ) {
		return [];
	}
	using store = await openStore( siteId );
	return store.list().map( toCheckpoint );
}

/** Deletes the checkpoint, and the data no other checkpoint of the site holds. */
export async function deleteCheckpoint( siteId: string, id: string ): Promise< void > {
	if ( ! fs.existsSync( storeFile( siteId ) ) ) {
		throw checkpointNotFoundError();
	}
	using store = await openStore( siteId );
	const deleted = store.list().find( ( snapshot ) => snapshot.id === id );
	if ( ! deleted ) {
		throw checkpointNotFoundError();
	}
	store.delete( [ id ] );
	await recordTracksEvent( TRACKS_EVENTS.CHECKPOINT_DELETE, {
		site_id: siteId,
		all: false,
		checkpoint_kind: deleted.metadata.kind,
	} );
}

/** Deletes every checkpoint of the site, manual ones included, after a save that is running. */
export async function deleteAllCheckpoints( siteId: string ): Promise< void > {
	if ( fs.existsSync( storeFile( siteId ) ) ) {
		using store = await openStore( siteId );
		store.deleteAll();
	}
	await recordTracksEvent( TRACKS_EVENTS.CHECKPOINT_DELETE, { site_id: siteId, all: true } );
}

/** Removes the store of a site that is being deleted. */
export function removeStore( siteId: string ): void {
	fs.rmSync( storeFolder( siteId ), { recursive: true, force: true } );
}

/**
 * Makes the site folder hold exactly what the checkpoint holds, after saving the folder as it is
 * as a "Before restore" checkpoint, which this returns. When the folder is unchanged since the
 * latest checkpoint, it returns that one instead. The caller stops the site first.
 */
export async function restoreCheckpoint( site: StoreSite, id: string ): Promise< Checkpoint > {
	assertCheckpointsSupported( site );
	const startedAt = Date.now();
	let target: Checkpoint | undefined;
	let success = false;
	try {
		using store = await openStore( site.id );
		const snapshot = store.list().find( ( candidate ) => candidate.id === id );
		if ( ! snapshot ) {
			throw checkpointNotFoundError();
		}
		target = toCheckpoint( snapshot );
		const undo = await store.restore( id, siteSource( site ), { metadata: { kind: 'restore' } } );
		// An index left from the database before the restore would describe the wrong log.
		fs.rmSync( path.join( site.path, DATABASE_INDEX ), { force: true } );
		cleanUp( store, STORAGE_CAP );
		success = true;
		return toCheckpoint( undo );
	} catch ( error ) {
		throw error instanceof SnapshotNotFoundError ? checkpointNotFoundError() : error;
	} finally {
		await recordTracksEvent( TRACKS_EVENTS.CHECKPOINT_RESTORE, {
			site_id: site.id,
			checkpoint_kind: target?.origin.kind,
			age_ms: target && startedAt - Date.parse( target.createdAt ),
			success,
			time_ms: Date.now() - startedAt,
		} );
	}
}
