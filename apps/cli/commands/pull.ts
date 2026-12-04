/**
 * `studio pull`: pulls a WordPress.com or Pressable site into an
 * existing local Studio site with Reprint.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { encodePassword } from '@studio/common/lib/passwords';
import { getRemoteSites, rememberRemoteSite } from '@studio/common/lib/remote-sites';
import {
	buildSyncEventProps,
	classifySyncSelection,
} from '@studio/common/lib/sync/build-sync-event-props';
import { formatRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { PullCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import chalk from 'chalk';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { linkPulledPreview } from 'cli/lib/cli-config/snapshots';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { wpcomPreviews } from 'cli/lib/preview-sites';
import { canUseExistingCore } from 'cli/lib/pull/local-core';
import {
	applySelection,
	type CliSelectionOptions,
	pullSelectionFromSyncOptions,
	clearPullSelection,
	hasPulledFiles,
	isFullPull,
	markFilesPulled,
	type PullSelection,
} from 'cli/lib/pull/pull-selection';
import { getPullSession, type PullSession, updateSiteRecord } from 'cli/lib/pull/pull-session';
import {
	normalizeSiteUrl,
	openExporter,
	type PullSource,
	resolveSourceSite,
} from 'cli/lib/pull/pull-source';
import { savePulledSiteStartOptions, startPulledSite } from 'cli/lib/pull/pulled-site-server';
import { getPushSizeWarning } from 'cli/lib/pull/push-size-warning';
import { toLinkState, toRealState } from 'cli/lib/pull/wp-content-swap';
import {
	type ReprintProcessResult,
	runReprintCommandUntilComplete,
} from 'cli/lib/pull/reprint-client';
import { ensureReprintKey, reprintKeyArgs } from 'cli/lib/pull/reprint-key';
import {
	getReprintMetadata,
	emptyReprintMetadata,
	type ReprintMetadata,
} from 'cli/lib/pull/reprint-metadata';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { withSiteOperation } from 'cli/lib/site-operations';
import { buildAutoLoginUrl } from 'cli/lib/site-utils';
import { getSiteVersion } from 'cli/lib/site-versions';
import {
	exitOnCancel,
	isCancellingSync,
	onCancel,
	reportSyncActivity,
} from 'cli/lib/sync-activity';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { findFailureCode } from 'cli/lib/utils';
import { isServerRunning, stopWordPressServer } from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import type { SyncSelectionProps } from '@studio/common/lib/sync/build-sync-event-props';
import type { SyncFailurePhase } from '@studio/common/lib/sync/classify-sync-failure';
import type { SyncSite } from '@studio/common/types/sync';
import type { PreviewSite } from '@studio/providers';
import type { builder } from 'cli/commands/pull.command';
import type { CommandArgs } from 'cli/types';

const logger = new Logger< LoggerAction >();

/** The selection given on the command line, or undefined for a bare `studio pull`. */
function cliSelectionFromArgs(
	argv: CommandArgs< typeof builder >
): CliSelectionOptions | undefined {
	const only = argv.only as string[] | undefined;
	// The app and the agent describe what to pull with `--options`.
	if ( argv.options ) {
		return pullSelectionFromSyncOptions( argv.options, only );
	}
	const skipDatabase = argv[ 'skip-database' ] as boolean;
	const skipFiles = argv[ 'skip-files' ] as boolean;
	if ( ! only?.length && ! skipDatabase && ! skipFiles ) {
		return undefined;
	}
	return { only, skipDatabase, skipFiles };
}

export async function commandHandler( argv: CommandArgs< typeof builder > ) {
	const verbose = argv.verbose;
	const stopListeningForCancel = exitOnCancel();

	try {
		await runCommand( argv.path, argv.remoteSite, verbose, cliSelectionFromArgs( argv ) );
		// The pulled site's server keeps handles open.
		process.exit( 0 );
	} catch ( error ) {
		if ( error instanceof PullError ) {
			logger.reportError( error );
			if ( verbose && error.technicalDetails ) {
				console.error( '\n' + chalk.dim( error.technicalDetails ) );
			} else if ( error.technicalDetails ) {
				console.error( chalk.dim( '\nRun with --verbose for detailed error output.' ) );
			}
		} else if ( error instanceof LoggerError ) {
			logger.reportError( error );
		} else {
			logger.reportError( new LoggerError( __( 'Failed to pull site' ), error ) );
		}
	} finally {
		stopListeningForCancel();
	}
}

/**
 * The source site's standing preview, or null when it is not one of the user's previews. Undefined
 * when previews could not be listed: that is not worth failing a pull over.
 */
async function findPreview( source: PullSource ): Promise< PreviewSite | null | undefined > {
	try {
		const previews = await wpcomPreviews.list( { token: source.wpComToken.accessToken } );
		return previews.find( ( preview ) => preview.id === source.wpComSite.id ) ?? null;
	} catch {
		return undefined;
	}
}

/** `site_kind` for `studio_sync_pull`: whether the pull came from one of the user's previews. */
function getSiteKind( run: PullRun ): 'preview' | 'site' | 'unknown' {
	if ( run.preview === undefined ) {
		return 'unknown';
	}
	return run.preview ? 'preview' : 'site';
}

/** The connected site this local site was last pulled from, so a repeat `studio pull` needs no site. */
async function lastPulledFrom( localSiteId: string ): Promise< string | undefined > {
	const pulled = ( await getRemoteSites( 'wpcom', localSiteId ) )
		.filter( ( connected ) => connected.lastPullTimestamp )
		.sort( ( a, b ) =>
			String( b.lastPullTimestamp ).localeCompare( String( a.lastPullTimestamp ) )
		);
	return pulled[ 0 ]?.url;
}

/** A failure to reach the remote site, with details shown under `--verbose`. */
class PullError extends LoggerError {
	technicalDetails: string;

	constructor( userMessage: string, technicalDetails: string ) {
		super( userMessage );
		this.technicalDetails = technicalDetails;
	}
}

/** What a pull got to, for the activity and Tracks reports. */
interface PullRun {
	selection?: SyncSelectionProps;
	siteId?: string;
	remoteSite?: SyncSite;
	preview?: PreviewSite | null;
	// Shown with the success, e.g. that the site is too big to push back.
	warning?: string;
	localChangesApplied: boolean;
	completed: boolean;
	// The step a failure is attributed to when its error names no cause of its own.
	failurePhase?: SyncFailurePhase;
}

/**
 * Pulls the remote site into the existing Studio site at `localPath`, and
 * reports its progress and outcome to the Studio app and Tracks.
 *
 * Every step is idempotent and Reprint keeps its own progress, so re-running
 * the command resumes an interrupted pull, or runs a delta sync once a full
 * pull has completed.
 */
export async function runCommand(
	localPath: string,
	remoteSite?: string,
	verbose = false,
	cliSelection?: CliSelectionOptions,
	onProgress?: ( message: string ) => void
): Promise< SyncSite | undefined > {
	const startedAt = Date.now();
	const run: PullRun = { localChangesApplied: false, completed: false };
	let stopReportingProgress = () => {};
	const stopForwardingProgress = onProgress ? logger.observeProgress( onProgress ) : () => false;
	let pullError: unknown;

	try {
		await pullSite( localPath, remoteSite, verbose, cliSelection, run, ( siteId ) => {
			stopReportingProgress = reportPullProgress( siteId, () => run.remoteSite?.id );
		} );
	} catch ( error ) {
		pullError = error;
	} finally {
		stopReportingProgress();
		stopForwardingProgress();
	}

	if ( run.siteId ) {
		await reportSyncActivity(
			run.siteId,
			pullError !== undefined
				? {
						kind: 'error',
						direction: 'pull',
						message: pullError instanceof Error ? pullError.message : String( pullError ),
						localChangesApplied: run.localChangesApplied,
				  }
				: run.completed
				? { kind: 'success', direction: 'pull', warning: run.warning }
				: { kind: 'cancelled', direction: 'pull' }
		);
	}

	// A user who cancels the site picker or the selection emits nothing: cancels aren't failures.
	if ( run.completed || pullError !== undefined ) {
		try {
			await recordTracksEvent( TRACKS_EVENTS.SYNC_PULL, {
				...buildSyncEventProps( {
					startedAt,
					site: run.remoteSite,
					selection: run.selection,
					error: pullError,
					hint: { code: findFailureCode( pullError ), phase: run.failurePhase },
				} ),
				site_kind: getSiteKind( run ),
				pull_engine: 'reprint',
			} );
		} catch {
			// Best-effort telemetry: never fail the pull over it.
		}
	}

	if ( pullError !== undefined ) {
		throw pullError;
	}
	return run.completed ? run.remoteSite : undefined;
}

/** Forwards the pull's progress to the Studio app. */
function reportPullProgress( siteId: string, getRemoteSiteId: () => number | undefined ) {
	void reportSyncActivity( siteId, { kind: 'pending', direction: 'pull' } );
	let lastMessage = '';
	return logger.observeProgress( ( message, action ) => {
		if ( message === lastMessage ) {
			return;
		}
		lastMessage = message;
		const percent = /\((\d+)%\)/.exec( message )?.[ 1 ];
		void reportSyncActivity( siteId, {
			kind: 'pending',
			direction: 'pull',
			remoteSiteId: getRemoteSiteId(),
			message,
			...( percent ? { progress: Math.min( 100, Number( percent ) ) } : {} ),
			...( action ? { action } : {} ),
		} );
	} );
}

async function pullSite(
	localPath: string,
	remoteSite: string | undefined,
	verbose: boolean,
	cliSelection: CliSelectionOptions | undefined,
	run: PullRun,
	onSiteLoaded: ( siteId: string ) => void
): Promise< void > {
	logger.reportStart( LoggerAction.LOAD_SITES, __( 'Loading site…' ) );
	const site = await getSiteByFolder( localPath );
	logger.reportSuccess( __( 'Site loaded' ) );
	run.siteId = site.id;
	onSiteLoaded( site.id );

	const sourceSite = await resolveSourceSite( remoteSite ?? ( await lastPulledFrom( site.id ) ) );
	if ( ! sourceSite ) {
		return;
	}
	run.remoteSite = sourceSite.wpComSite;
	run.failurePhase = 'remote_backup';
	run.preview = await findPreview( sourceSite );
	const environmentMessage = run.preview
		? __( 'Source is a temporary preview site.' )
		: formatRemoteEnvironment( sourceSite.wpComSite );
	const normalizedRemoteUrl = normalizeSiteUrl( sourceSite.url );
	// Fails early with an "update Jetpack" message on a site that can't export.
	const { apiUrl } = await openExporter( sourceSite );
	const studioMetadata = getPullSession( site );

	const isRepull = Boolean( site.importComplete );

	const hadScratch =
		fs.existsSync( studioMetadata.stateDirectory ) &&
		fs.readdirSync( studioMetadata.stateDirectory ).length > 0;

	if ( isRepull ) {
		// The cached preflight from the last pull may be days old.
		fs.rmSync( path.join( studioMetadata.stateDirectory, 'preflight.json' ), { force: true } );
	}

	fs.mkdirSync( studioMetadata.runtimeDirectory, { recursive: true } );
	fs.mkdirSync( studioMetadata.sitePath, { recursive: true } );

	if ( isRepull ) {
		console.log( `Updating "${ site.name }" from ${ normalizedRemoteUrl } (delta sync)` );
		console.log( '' );
	} else if ( hadScratch ) {
		console.log( `Resuming previous pull of "${ site.name }" from ${ normalizedRemoteUrl }` );
		console.log( '' );
	} else {
		console.log( `Pulling "${ site.name }" from ${ normalizedRemoteUrl }` );
	}
	console.log( `Technical directory: ${ studioMetadata.technicalSiteDirectory }` );
	console.log( environmentMessage );
	console.log( `Site directory: ${ studioMetadata.sitePath }` );
	console.log( '' );

	let wasRunning = false;
	try {
		wasRunning = Boolean( await isServerRunning( site.id ) );
	} finally {
		await disconnectFromDaemon();
	}

	site.technicalSiteDirectory = studioMetadata.technicalSiteDirectory;
	await updateSiteRecord( site.id, ( record ) => {
		record.technicalSiteDirectory = studioMetadata.technicalSiteDirectory;
	} );

	try {
		await ensureReprintKey( sourceSite );
		await runPreflight( studioMetadata, apiUrl, verbose );
		const reprintMetadata = await getReprintMetadata( {
			apiUrl,
			stateDirectory: studioMetadata.stateDirectory,
			verbose,
		} );
		// Asked before the site is marked `pulling`, so cancelling changes nothing.
		const selection = await applySelection( {
			session: studioMetadata,
			isFirstPull: ! site.importComplete || ! reprintMetadata.hasLocalIndex,
			reprintMetadata,
			cli: cliSelection,
			wpComAccessToken: sourceSite.wpComToken.accessToken,
			wpComSiteId: sourceSite.wpComSite.id,
			filesUnavailable: sourceSite.wpComSite.pushNeedsUpgrade,
			abortInterruptedPull: async () => {
				await runReprintCommandUntilComplete(
					[
						'pull-files',
						apiUrl,
						'--abort',
						`--state-dir=${ studioMetadata.stateDirectory }`,
						`--fs-root=${ studioMetadata.rawDirectory }`,
					],
					undefined,
					{ verboseCommands: verbose }
				);
			},
		} );
		if ( ! selection ) {
			console.log( __( 'Cancelled.' ) );
			return;
		}

		run.selection = classifySyncSelection( selection );

		await withSiteOperation( site.path, 'import', async () => {
			const contentDir = reprintMetadata.sourceSite.contentDirectory;
			// An earlier pull that was killed while Reprint ran left wp-content linked into raw/.
			if ( toRealState( studioMetadata, contentDir ) ) {
				logger.reportSuccess( __( 'Restored wp-content from an interrupted pull' ) );
			}
			const pulledAt = isFullPull( selection ) ? Date.now() : undefined;
			const plan = planReprintPull(
				studioMetadata,
				apiUrl,
				verbose,
				! isRepull,
				selection,
				reprintMetadata
			);

			// Until the site is marked `pulling` it is as it was, so a pull that stops leaves nothing
			// to undo. The logger action goes first: it is what stops the pull being cancelled
			// (`canCancelPull`), so a cancel can't land once the site is marked.
			const startChangingSite = async ( message: string ) => {
				if ( isCancellingSync() ) {
					// A cancel that landed while no step was running, so nothing failed. The cancel
					// exits the process; the site must not change before it does.
					await new Promise< never >( () => {} );
				}
				logger.reportStart( LoggerAction.UPDATE_SITE, message );
				run.localChangesApplied = true;
				site.status = 'pulling';
				await updateSiteRecord( site.id, ( record ) => {
					record.status = 'pulling';
				} );
			};

			// A first pull downloads into Reprint's own folder, which the site doesn't run from yet,
			// so the download can be cancelled. A re-pull's site already runs from that folder.
			if ( isRepull ) {
				await startChangingSite( __( 'Pulling site…' ) );
			} else {
				logger.reportStart( LoggerAction.DOWNLOAD_FILES, __( 'Pulling site…' ) );
			}
			// Reprint works on its own layout, where wp-content is a link into raw/. A re-pull links
			// the site's wp-content there while Reprint runs; `applyReprintPull` moves it back.
			const restoreWpContent = async () => {
				toRealState( studioMetadata, contentDir );
			};
			// A server running while wp-content moves keeps PHP's cached paths (and the Jetpack
			// autoloader's), and fatals with "Cannot redeclare class" until restarted. On Windows its
			// open handles would also block the move. So a re-pull stops a site that was running
			// before each move and starts it after. Only `wasRunning` is consulted, so a site that
			// wasn't running costs no further daemon round trip.
			const withSiteStopped = async ( move: () => void ) => {
				if ( ! isRepull || ! wasRunning ) {
					move();
					return;
				}
				try {
					await connectToDaemon();
					await stopWordPressServer( site.id );
				} finally {
					await disconnectFromDaemon();
				}
				move();
				await startPulledSite( site, logger, savePulledSiteStartOptions( studioMetadata ), {
					restart: false,
				} );
				// Starting reports its own steps, which would make the pull cancellable again.
				logger.reportStart( LoggerAction.UPDATE_SITE, __( 'Pulling site…' ) );
			};
			const dropCancelRestore = onCancel( restoreWpContent );
			try {
				if ( isRepull ) {
					await withSiteStopped( () => toLinkState( studioMetadata, contentDir ) );
				}
				await downloadReprintPull( plan );
				run.failurePhase = 'local_import';
				if ( ! isRepull ) {
					await startChangingSite( __( 'Setting up the pulled site…' ) );
				}
				await applyReprintPull( plan, withSiteStopped );
			} catch ( error ) {
				if ( ! isCancellingSync() ) {
					await withSiteStopped( () => {
						toRealState( studioMetadata, contentDir );
					} ).catch( () => undefined );
				}
				throw error;
			} finally {
				dropCancelRestore();
			}

			// The site keeps its own wp-config.php, so point it at the pulled tables. A site created
			// without starting has none yet; the database settings are unused, as the site runs on SQLite.
			const tablePrefix = reprintMetadata.sourceSite.tablePrefix;
			if ( ! selection.skipDatabase && tablePrefix ) {
				await using command = await runWpCliCommand(
					site,
					fs.existsSync( path.join( site.path, 'wp-config.php' ) )
						? [ 'config', 'set', 'table_prefix', tablePrefix, '--type=variable' ]
						: [
								'config',
								'create',
								'--dbname=wordpress',
								'--dbuser=root',
								`--dbprefix=${ tablePrefix }`,
								'--skip-check',
								'--skip-salts',
						  ]
				);
				if ( ( await command.response.exitCode ) !== 0 ) {
					logger.reportWarning(
						sprintf(
							/* translators: %s: the remote site's database table prefix */
							__( 'Could not set $table_prefix to "%s" in wp-config.php.' ),
							tablePrefix
						)
					);
				}
			}

			// Makes `studio site start` serve the pulled runtime instead of the blank install.
			logger.reportStart( LoggerAction.CREATE_SITE, `Linking pulled files to "${ site.name }"…` );
			site.runtimeBlueprintPath = studioMetadata.runtimeBlueprintPath;
			await updateSiteRecord( site.id, ( record ) => {
				record.runtimeBlueprintPath = studioMetadata.runtimeBlueprintPath;
			} );
			logger.reportSuccess( `Site "${ site.name }" updated` );

			run.warning = await getPushSizeWarning( site.path );
			if ( run.warning ) {
				logger.reportWarning( run.warning );
			}

			// The pulled database has no local admin user, so auto-login needs credentials to create one.
			if ( ! site.adminPassword ) {
				const adminPassword = encodePassword( crypto.randomBytes( 24 ).toString( 'base64url' ) );
				site.adminPassword = adminPassword;
				await updateSiteRecord( site.id, ( record ) => {
					record.adminPassword = adminPassword;
				} );
			}

			const runtimeStartOptions = savePulledSiteStartOptions( studioMetadata );

			logger.reportStart( LoggerAction.START_SITE, __( 'Starting WordPress server…' ) );

			await startPulledSite( site, logger, runtimeStartOptions, {
				restart: ! isRepull && wasRunning,
			} );
			let localVersionId: string | null = null;
			if ( pulledAt !== undefined ) {
				try {
					localVersionId = await getSiteVersion( site.id, site.path );
				} catch {
					/* Keep a successful pull usable when comparison fails. */
				}
			}
			try {
				if ( run.preview ) {
					// Count remote edits during the pull, even though the local version includes startup.
					await linkPulledPreview(
						site.id,
						sourceSite.wpComToken.id,
						run.preview,
						sourceSite.wpComSite,
						pulledAt === undefined
							? undefined
							: { syncedAt: pulledAt, versionId: localVersionId ?? undefined }
					);
				} else {
					await rememberRemoteSite( 'wpcom', site.id, sourceSite.wpComSite, {
						synced: 'pull',
						localVersionId,
					} );
				}
			} catch ( error ) {
				logger.reportError(
					new LoggerError( __( 'Failed to save connected site' ), error ),
					false
				);
			}

			if ( studioMetadata.localUrl ) {
				console.log( '' );
				console.log( `Site "${ site.name }" is ready.` );
				console.log( '' );
				printSiteUrls( studioMetadata.localUrl );
			}

			// So the next pull asks again instead of reusing this choice.
			clearPullSelection( studioMetadata );

			site.importComplete = true;
			site.status = 'ready';
			await updateSiteRecord( site.id, ( record ) => {
				record.importComplete = true;
				record.status = 'ready';
			} );

			run.completed = true;
			console.log( '' );
			console.log( `Site "${ site.name }" pulled successfully.` );
			console.log( environmentMessage );
			console.log( '' );
			if ( studioMetadata.localUrl ) {
				printSiteUrls( studioMetadata.localUrl );
			}
		} );
	} catch ( error ) {
		if ( isCancellingSync() ) {
			// The step failed because the cancel killed it. The cancel reports the outcome, then
			// exits; reporting a failure here would race it.
			await new Promise< never >( () => {} );
		}
		if ( site.status === 'pulling' ) {
			site.status = 'pull-failed';
			await updateSiteRecord( site.id, ( record ) => {
				record.status = 'pull-failed';
			} );
		}

		// The remote is remembered only once a pull succeeds, so name it for the resume.
		const resumeCommand = [
			'studio pull',
			`--path "${ localPath }"`,
			`--remote-site ${ sourceSite.wpComSite.id }`,
		];
		console.log( '' );
		console.log( 'To resume this pull, re-run the same command:' );
		console.log( `  ${ resumeCommand.join( ' ' ) }` );
		console.log( '' );

		if ( error instanceof LoggerError ) {
			throw error;
		}
		throw new LoggerError( __( 'Failed to pull site' ), error );
	}
}

/**
 * Checks that the remote exporter is reachable. A passing check is cached in
 * `preflight.json` so a resumed pull skips it.
 */
async function runPreflight(
	sessionMetadata: PullSession,
	sourceSiteApiUrl: string,
	verbose = false
): Promise< void > {
	const preflightCachePath = path.join( sessionMetadata.stateDirectory, 'preflight.json' );

	if ( fs.existsSync( preflightCachePath ) ) {
		return;
	}

	logger.reportStart( LoggerAction.PREFLIGHT, __( 'Initiating the migration…' ) );

	let preflightResult: ReprintProcessResult;
	try {
		preflightResult = await runReprintCommandUntilComplete(
			[
				'preflight',
				sourceSiteApiUrl,
				'--no-adaptive',
				...reprintKeyArgs(),
				`--state-dir=${ sessionMetadata.stateDirectory }`,
				`--fs-root=${ sessionMetadata.rawDirectory }`,
			],
			undefined,
			{ verboseCommands: verbose }
		);
	} catch ( preflightError ) {
		const details =
			preflightError instanceof Error ? preflightError.message : String( preflightError );
		throw new PullError( __( 'Could not connect to the remote site.' ), details );
	}

	const raw = preflightResult.stdout.trim();
	let envelope: Record< string, unknown >;
	try {
		envelope = JSON.parse( raw );
	} catch {
		throw new PullError(
			__( 'The remote site did not respond with a recognized format.' ),
			`stdout: ${ raw }\nstderr: ${ preflightResult.stderr }`
		);
	}

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const preflightData: any = envelope.data ?? envelope;
	if ( ! preflightData.ok ) {
		const errorDetail = preflightData.error || '';
		const isJsonParseError = /^Invalid JSON\b/i.test( String( errorDetail ) );
		const userMessage = isJsonParseError
			? __( 'The remote site responded with HTML instead of the expected export API.' )
			: __( 'Remote site preflight check failed.' );

		throw new PullError(
			userMessage,
			preflightResult.stdout.trim() + '\n' + preflightResult.stderr.trim()
		);
	}

	const versions = {
		wp_version: preflightData.database?.wp?.wp_version || undefined,
		php_version: preflightData.php?.version || undefined,
	};

	fs.writeFileSync( preflightCachePath, JSON.stringify( versions, null, 2 ) + '\n' );
	logger.reportSuccess(
		`Connected – WordPress ${ versions.wp_version || 'unknown' }, PHP ${
			versions.php_version || 'unknown'
		}`
	);
}

interface ReprintPullPlan {
	metadata: PullSession;
	apiUrl: string;
	verbose: boolean;
	isFirstPull: boolean;
	selection: PullSelection;
	sqlitePath: string;
	pullsCore: boolean;
	filesArgs: string[];
	contentDir: string | null;
}

/**
 * Works out what a Reprint pull fetches and where. The pull runs in two halves:
 * `downloadReprintPull` fetches the selected files and database into Reprint's own folder, and
 * `applyReprintPull` sets the site up from them. Each step is a separate Reprint command, so a
 * selection can skip the database.
 */
export function planReprintPull(
	metadata: PullSession,
	apiUrl: string,
	verbose: boolean,
	isFirstPull: boolean,
	selection: PullSelection = {},
	reprintMetadata: ReprintMetadata = emptyReprintMetadata
): ReprintPullPlan {
	// The database lives in the pulled wp-content, or in the local one when
	// the remote's location is unknown and the database isn't pulled.
	const contentDir = reprintMetadata.sourceSite.contentDirectory;
	let importedSqlitePath: string;
	if ( contentDir ) {
		importedSqlitePath = path.join(
			metadata.rawDirectory,
			...contentDir.split( '/' ).filter( Boolean ),
			'database',
			'.ht.sqlite'
		);
	} else if ( selection.skipDatabase ) {
		importedSqlitePath = path.join( metadata.sitePath, 'wp-content', 'database', '.ht.sqlite' );
	} else {
		importedSqlitePath = path.join( metadata.rawDirectory, 'wp-content', 'database', '.ht.sqlite' );
	}

	let sqlitePath = importedSqlitePath;
	if ( selection.skipDatabase ) {
		const existingSqlitePath = [
			importedSqlitePath,
			path.join( metadata.sitePath, 'wp-content', 'database', '.ht.sqlite' ),
			path.join( metadata.rawDirectory, 'wp-content', 'database', '.ht.sqlite' ),
		].find( ( candidate ) => fs.existsSync( candidate ) );
		if ( existingSqlitePath ) {
			sqlitePath = existingSqlitePath;
		}
	}

	// A database-only first pull still pulls core even when the site could use its own. Without
	// any pulled files, flat-docroot couldn't set the site up the way it does after other first
	// pulls, with wp-content linked to the pulled copy.
	const pullsCore =
		!! selection.databaseOnly ||
		! canUseExistingCore( metadata.sitePath, reprintMetadata.sourceSite.wordpressVersion );
	const filesArgs = filesSelectionArgs( selection, contentDir, pullsCore );

	return {
		metadata,
		apiUrl,
		verbose,
		isFirstPull,
		selection,
		sqlitePath,
		pullsCore,
		filesArgs,
		contentDir,
	};
}

function runReprintStep( plan: ReprintPullPlan, progressLabel: string, args: string[] ) {
	return runReprintCommandUntilComplete( args, ( progress ) => logger.reportProgress( progress ), {
		progressLabel,
		verboseCommands: plan.verbose,
	} );
}

/**
 * Fetches the selected files and database into Reprint's own folder. A first pull's site doesn't
 * run from that folder yet; a re-pull's does, so its download changes the site.
 */
export async function downloadReprintPull( plan: ReprintPullPlan ): Promise< void > {
	const { metadata, apiUrl, isFirstPull, selection, sqlitePath, filesArgs } = plan;

	if ( ! selection.skipFiles && ! hasPulledFiles( metadata ) ) {
		const pullFiles = () =>
			runReprintStep( plan, __( 'Pulling files' ), [
				'pull-files',
				apiUrl,
				...filesArgs,
				'--mode=mirror',
				// A later pull restores the files a previous pull brought in and keeps the ones the
				// user added locally since, like a theme in progress, which a mirror would delete.
				...( isFirstPull ? [] : [ '--on-fs-root-nonempty=preserve-local' ] ),
				'--no-adaptive',
				...reprintKeyArgs(),
				`--state-dir=${ metadata.stateDirectory }`,
				`--fs-root=${ metadata.rawDirectory }`,
			] );
		// A mirror deletes the files a previous pull brought in that the remote no longer has, the
		// local database among them.
		await ( selection.skipDatabase &&
		( sqlitePath.startsWith( metadata.rawDirectory + path.sep ) ||
			sqlitePath.startsWith( path.join( metadata.sitePath, 'wp-content' ) + path.sep ) )
			? keepingDatabase( path.dirname( sqlitePath ), metadata.stateDirectory, pullFiles )
			: pullFiles() );
		markFilesPulled( metadata );
	}

	if ( ! selection.skipDatabase ) {
		await runReprintStep( plan, __( 'Pulling database' ), [
			'pull-db',
			apiUrl,
			'--target-engine=sqlite',
			`--target-sqlite-path=${ sqlitePath }`,
			`--new-site-url=${ metadata.localUrl! }`,
			'--no-adaptive',
			...reprintKeyArgs(),
			`--state-dir=${ metadata.stateDirectory }`,
			`--fs-root=${ metadata.rawDirectory }`,
		] );
	}
}

/** Sets the site up from what `downloadReprintPull` fetched. */
export async function applyReprintPull(
	plan: ReprintPullPlan,
	aroundMoveBack: ( move: () => void ) => Promise< void > = async ( move ) => move()
): Promise< void > {
	const { metadata, apiUrl, isFirstPull, selection, pullsCore } = plan;

	// A pull without files leaves the layout as it is: the pulled tree has nothing new to link, and
	// it may hold no core, or older core than the site's. A first pull always has files.
	if ( ! selection.skipFiles ) {
		// Keeps the plugins, themes and uploads only the blank install has, which
		// flat-docroot would otherwise replace. Later pulls have nothing to merge.
		if ( isFirstPull ) {
			await runReprintStep( plan, __( 'Merging local content' ), [
				'merge-wp-content',
				apiUrl,
				`--from=${ path.join( metadata.sitePath, 'wp-content' ) }`,
				`--state-dir=${ metadata.stateDirectory }`,
				`--fs-root=${ metadata.rawDirectory }`,
			] );
		}

		// `--force` replaces the blank install's wp-content on a first pull. Without it, a later pull
		// never replaces the site's own files next to core.
		await runReprintStep( plan, __( 'Flattening layout' ), [
			'flat-docroot',
			apiUrl,
			`--flatten-to=${ metadata.sitePath }`,
			`--core-files=${ pullsCore ? 'copy' : 'use-existing' }`,
			...( isFirstPull ? [ '--force' ] : [] ),
			`--state-dir=${ metadata.stateDirectory }`,
			`--fs-root=${ metadata.rawDirectory }`,
		] );
	}

	// The site runs from a real wp-content. apply-runtime needs no raw/ layout, and must run after
	// the move: it resolves the database directory through links.
	await aroundMoveBack( () => {
		toRealState( metadata, plan.contentDir );
	} );

	// Last, so it picks up the database credentials pull-db stored. The SQLite
	// target is passed explicitly for pulls that skipped the database.
	await runReprintStep( plan, __( 'Preparing runtime' ), [
		'apply-runtime',
		apiUrl,
		'--runtime=nginx-fpm',
		'--target-engine=sqlite',
		`--target-sqlite-path=${ path.join(
			metadata.sitePath,
			'wp-content',
			'database',
			'.ht.sqlite'
		) }`,
		`--output-dir=${ metadata.runtimeDirectory }`,
		`--flat-document-root=${ metadata.sitePath }`,
		`--state-dir=${ metadata.stateDirectory }`,
	] );

	logger.reportSuccess( __( 'Site pulled' ) );
}

/** Reprint's selector for the WordPress core the remote runs, and only that version. */
const WP_CORE = ':wp-core:';

/**
 * The `pull-files` arguments that select what to pull. A full pull never takes the remote's
 * wp-config.php, so the site keeps its own, unless the remote's wp-content location is unknown:
 * then it takes everything.
 */
function filesSelectionArgs(
	selection: PullSelection,
	contentDir: string | null,
	pullsCore: boolean
): string[] {
	const core = pullsCore ? [ WP_CORE ] : [];
	if ( selection.databaseOnly || selection.fileOnlyPaths?.length ) {
		return [ ...core, ...( selection.fileOnlyPaths ?? [] ) ].map(
			( onlyPath ) => `--only=${ onlyPath }`
		);
	}
	if ( ! contentDir ) {
		return [];
	}
	return [ ':wp-content:', ...core ].map( ( selector ) => `--include=${ selector }` );
}

/**
 * Sets the local database directory aside while `run` runs and puts it back after, also when an
 * interrupted pull left it set aside.
 */
async function keepingDatabase(
	databaseDirectory: string,
	stateDirectory: string,
	run: () => Promise< unknown >
): Promise< void > {
	const keptDirectory = path.join( stateDirectory, 'kept-database' );
	const restore = () => {
		if ( fs.existsSync( keptDirectory ) ) {
			fs.rmSync( databaseDirectory, { recursive: true, force: true } );
			fs.mkdirSync( path.dirname( databaseDirectory ), { recursive: true } );
			fs.renameSync( keptDirectory, databaseDirectory );
		}
	};
	restore();
	if ( fs.existsSync( databaseDirectory ) ) {
		fs.renameSync( databaseDirectory, keptDirectory );
	}
	try {
		await run();
	} finally {
		restore();
	}
}

function printSiteUrls( localUrl: string ): void {
	console.log( __( 'Site URL: ' ), buildAutoLoginUrl( localUrl ) );
	console.log(
		__( 'WP Admin: ' ),
		buildAutoLoginUrl( localUrl, new URL( '/wp-admin/', localUrl ).toString() )
	);
	console.log( '' );
}
