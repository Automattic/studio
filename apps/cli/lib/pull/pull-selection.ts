import fs from 'fs';
import path from 'path';
import { __ } from '@wordpress/i18n';
import { type PullSession } from 'cli/lib/pull/pull-session';
import { type ReprintMetadata } from 'cli/lib/pull/reprint-metadata';
import {
	buildCategoryPullTree,
	fetchJetpackPullTree,
	mapCliOnlyToReprint,
	selectPullItems,
} from 'cli/lib/pull/reprint-selector';
import { LoggerError } from 'cli/logger';
import type { SyncOption } from '@studio/common/types/sync';

/** What to pull. An empty selection pulls everything. */
export interface PullSelection {
	skipDatabase?: boolean;
	/** Pulls only the database and keeps the local files. Only for sites pulled before. */
	skipFiles?: boolean;
	/** The first pull of a site, with only the database picked. Later pulls use `skipFiles`. */
	databaseOnly?: boolean;
	fileOnlyPaths?: string[];
}

/** Whether the selection pulls the whole site: every file and the database. */
export function isFullPull( selection: PullSelection ): boolean {
	return (
		! selection.skipFiles &&
		! selection.skipDatabase &&
		! selection.databaseOnly &&
		! selection.fileOnlyPaths?.length
	);
}

/** The `--only` and `--skip-database` flags. */
export interface CliSelectionOptions {
	only?: string[];
	skipDatabase?: boolean;
	skipFiles?: boolean;
}

const FILE_SYNC_OPTIONS = [ 'plugins', 'themes', 'uploads' ] as const;

/**
 * The selection for the sync options the app and the agent send, such as `themes,sqls`. `contents`
 * stands for the rest of wp-content, so it pulls every file. With the `paths` option, `only` holds
 * the picked files.
 */
export function pullSelectionFromSyncOptions(
	options: SyncOption[],
	only: string[] = []
): CliSelectionOptions {
	if ( options.length === 0 || options.includes( 'all' ) ) {
		return {};
	}
	const skipDatabase = ! options.includes( 'sqls' );
	if ( options.includes( 'contents' ) ) {
		return { skipDatabase };
	}
	const files = only.length
		? only
		: FILE_SYNC_OPTIONS.filter( ( option ) => options.includes( option ) );
	return files.length > 0 ? { only: files, skipDatabase } : { skipFiles: true };
}

/**
 * Stores the selection until the pull completes: a resumed pull must reuse
 * it, because Reprint won't resume a file pull whose `--only` paths changed.
 */
const SELECTION_FILE = 'selection.json';

function getSelectionPath( session: PullSession ): string {
	return path.join( session.stateDirectory, SELECTION_FILE );
}

function readPullSelection( session: PullSession ): PullSelection | null {
	try {
		return JSON.parse( fs.readFileSync( getSelectionPath( session ), 'utf-8' ) );
	} catch {
		return null;
	}
}

function savePullSelection( session: PullSession, selection: PullSelection ): void {
	fs.mkdirSync( session.stateDirectory, { recursive: true } );
	fs.writeFileSync( getSelectionPath( session ), JSON.stringify( selection, null, 2 ) + '\n' );
}

export function clearPullSelection( session: PullSession ): void {
	fs.rmSync( getSelectionPath( session ), { force: true } );
	forgetPulledFiles( session );
}

/**
 * Marks that the pull with the stored selection has fetched its files. Reprint refuses to run
 * `pull-files` while an interrupted `pull-db` has resume state, so a resumed pull must go
 * straight to the database.
 */
const FILES_PULLED_FILE = 'files-pulled';

function getFilesPulledPath( session: PullSession ): string {
	return path.join( session.stateDirectory, FILES_PULLED_FILE );
}

export function markFilesPulled( session: PullSession ): void {
	fs.mkdirSync( session.stateDirectory, { recursive: true } );
	fs.writeFileSync( getFilesPulledPath( session ), '' );
}

export function hasPulledFiles( session: PullSession ): boolean {
	return fs.existsSync( getFilesPulledPath( session ) );
}

function forgetPulledFiles( session: PullSession ): void {
	fs.rmSync( getFilesPulledPath( session ), { force: true } );
}

/**
 * `db-pull` is a stage only `pull-db` has. As the last stage Reprint completed, it means a
 * `pull-db` stopped in its import, so the files before it were pulled. This covers pulls that
 * stopped before Studio marked them.
 */
function resumeInterruptedDatabasePull(
	session: PullSession,
	selection: PullSelection,
	reprintMetadata: ReprintMetadata
): void {
	if ( ! selection.skipDatabase && reprintMetadata.pullStage === 'db-pull' ) {
		markFilesPulled( session );
	}
}

/**
 * Decides what this pull includes: the selection of an interrupted pull when
 * no selection is given, else the given one (`cli`) or the user's choice in the
 * interactive picker. Without a terminal or flags, everything is pulled. A
 * given selection that differs from an interrupted pull's replaces it, after
 * `abortInterruptedPull` clears the progress Reprint would otherwise refuse to
 * resume with other paths. Returns null when the user cancels.
 */
export async function applySelection( params: {
	session: PullSession;
	isFirstPull: boolean;
	reprintMetadata: ReprintMetadata;
	/** The selection given on the command line, or undefined when none is. */
	cli: CliSelectionOptions | undefined;
	wpComAccessToken: string;
	wpComSiteId: number;
	filesUnavailable?: boolean;
	abortInterruptedPull?: () => Promise< void >;
} ): Promise< PullSelection | null > {
	const persisted = readPullSelection( params.session );
	if ( persisted && ! params.cli ) {
		resumeInterruptedDatabasePull( params.session, persisted, params.reprintMetadata );
		return persisted;
	}

	const selection = await chooseSelection( { ...params, cli: params.cli ?? {} } );
	if ( ! selection ) {
		return null;
	}
	if ( persisted && isSameSelection( persisted, selection ) ) {
		resumeInterruptedDatabasePull( params.session, selection, params.reprintMetadata );
	} else {
		forgetPulledFiles( params.session );
		if ( persisted ) {
			await params.abortInterruptedPull?.();
		}
	}
	savePullSelection( params.session, selection );
	return selection;
}

function isSameSelection( a: PullSelection, b: PullSelection ): boolean {
	return (
		!! a.skipDatabase === !! b.skipDatabase &&
		!! a.skipFiles === !! b.skipFiles &&
		!! a.databaseOnly === !! b.databaseOnly &&
		JSON.stringify( a.fileOnlyPaths ?? [] ) === JSON.stringify( b.fileOnlyPaths ?? [] )
	);
}

async function chooseSelection( params: {
	session: PullSession;
	isFirstPull: boolean;
	reprintMetadata: ReprintMetadata;
	cli: CliSelectionOptions;
	wpComAccessToken: string;
	wpComSiteId: number;
	filesUnavailable?: boolean;
} ): Promise< PullSelection | null > {
	const { session, isFirstPull, reprintMetadata, cli, wpComAccessToken, wpComSiteId } = params;

	// A site that has never started has no database to keep.
	const assertLocalDatabaseAvailable = ( selection: PullSelection ): void => {
		if ( ! selection.skipDatabase ) {
			return;
		}
		const contentDir = reprintMetadata.sourceSite.contentDirectory;
		const rawContentPath = contentDir
			? path.join( session.rawDirectory, ...contentDir.split( '/' ).filter( Boolean ) )
			: path.join( session.rawDirectory, 'wp-content' );
		const candidates = [
			path.join( session.sitePath, 'wp-content', 'database', '.ht.sqlite' ),
			path.join( rawContentPath, 'database', '.ht.sqlite' ),
			path.join( session.rawDirectory, 'wp-content', 'database', '.ht.sqlite' ),
		];
		if ( ! candidates.some( ( candidate ) => fs.existsSync( candidate ) ) ) {
			throw new LoggerError(
				__(
					'The local site has no database yet (it is created the first time the site starts), so the database cannot be excluded from this pull. Include the database, or start the site once and pull again.'
				)
			);
		}
	};

	if ( cli.skipFiles ) {
		if ( isFirstPull ) {
			throw new LoggerError(
				__(
					'The first pull of a site has to include its files. Pull the whole site once, then pull only the database.'
				)
			);
		}
		return { skipFiles: true };
	}

	const cliOnly = cli.only?.filter( ( value ) => value.trim().length > 0 ) ?? [];
	const cliDriven = cliOnly.length > 0 || cli.skipDatabase;

	if ( cliDriven ) {
		const selection: PullSelection = {
			skipDatabase: !! cli.skipDatabase,
		};
		if ( cliOnly.length > 0 ) {
			const contentDir = reprintMetadata.sourceSite.contentDirectory;
			if ( ! contentDir ) {
				throw new LoggerError(
					__(
						"Could not determine the remote site's wp-content directory, so --only cannot be used for this site. WordPress or its database could not be loaded on the remote site. Check that the remote site works, then try again."
					)
				);
			}
			const onlyPaths = mapCliOnlyToReprint( cliOnly );
			if ( onlyPaths.length > 0 ) {
				selection.fileOnlyPaths = onlyPaths;
			}
		}
		assertLocalDatabaseAvailable( selection );
		return selection;
	}

	const contentDir = reprintMetadata.sourceSite.contentDirectory;
	if ( ! process.stdin.isTTY || ! contentDir ) {
		return {};
	}
	let filesUnavailable = params.filesUnavailable ?? false;
	let tree;
	try {
		tree = filesUnavailable
			? buildCategoryPullTree()
			: await fetchJetpackPullTree( wpComAccessToken, wpComSiteId );
	} catch ( error ) {
		if ( ! ( error instanceof LoggerError ) || error.code !== 'missing_backup' ) {
			throw error;
		}
		filesUnavailable = true;
		tree = buildCategoryPullTree();
	}
	if ( tree.length === 0 ) {
		return {};
	}
	const picked = await selectPullItems( tree, {
		allowDatabaseOnly: isFirstPull,
		token: filesUnavailable ? undefined : wpComAccessToken,
		remoteSiteId: filesUnavailable ? undefined : wpComSiteId,
	} );
	if ( ! picked ) {
		return null;
	}
	const selection: PullSelection = {
		skipDatabase: picked.skipDatabase,
	};
	// The picker offers a database-only pull only on a first pull.
	if ( ! picked.hasAnyFile ) {
		selection.databaseOnly = true;
	} else if ( picked.fileOnlyPaths.length > 0 ) {
		selection.fileOnlyPaths = picked.fileOnlyPaths;
	}
	assertLocalDatabaseAvailable( selection );
	return selection;
}
