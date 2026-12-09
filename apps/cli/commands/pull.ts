/**
 * `studio pull`: pulls a WordPress.com or Pressable site into an
 * existing local Studio site with Reprint.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { encodePassword } from '@studio/common/lib/passwords';
import { rememberRemoteSite } from '@studio/common/lib/remote-sites';
import {
	buildSyncEventProps,
	classifySyncSelection,
} from '@studio/common/lib/sync/build-sync-event-props';
import { formatRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { PullCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import chalk from 'chalk';
import { clearSiteLatestCliPid, getSiteByFolder } from 'cli/lib/cli-config/sites';
import { linkPulledPreview } from 'cli/lib/cli-config/snapshots';
import { disconnectFromDaemon } from 'cli/lib/daemon-client';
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
import { startPulledSite } from 'cli/lib/pull/pulled-site-server';
import { getPushSizeWarning } from 'cli/lib/pull/push-size-warning';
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
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { withSiteOperation } from 'cli/lib/site-operations';
import { buildAutoLoginUrl } from 'cli/lib/site-utils';
import { getSiteVersion } from 'cli/lib/site-versions';
import { syncedSite } from '@studio/common/lib/sync/synced-site';
import { exitOnCancel, isCancellingSync, reportSyncActivity } from 'cli/lib/sync-activity';
import {
	describePullSelection,
	describeTransfer,
	reviewInTerminal,
	type ReviewTransfer,
} from 'cli/lib/sync-review';
import { chooseConnectedSite, connectedSites } from 'cli/lib/sync-site-picker';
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
		const remoteSite = await runCommand(
			argv.path,
			argv.remoteSite,
			verbose,
			cliSelectionFromArgs( argv ),
			undefined,
			{
				dryRun: argv.dryRun,
				review: reviewInTerminal,
			}
		);
		logger.reportResult( remoteSite && syncedSite( remoteSite ) );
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

/** A failure to reach the remote site, with details shown under `--verbose`. */
class PullError extends LoggerError {
	technicalDetails: string;

	constructor( userMessage: string, technicalDetails: string ) {
		super( userMessage );
		this.technicalDetails = technicalDetails;
	}
}

interface PullFlags {
	// Says what the pull would do, then stops before changing anything.
	dryRun?: boolean;
	review?: ReviewTransfer;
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
	onProgress?: ( message: string ) => void,
	{ dryRun = false, review }: PullFlags = {}
): Promise< SyncSite | undefined > {
	const startedAt = Date.now();
	const run: PullRun = { localChangesApplied: false, completed: false };
	let stopReportingProgress = () => {};
	const stopForwardingProgress = onProgress ? logger.observeProgress( onProgress ) : () => false;
	let pullError: unknown;

	try {
		await pullSite(
			localPath,
			remoteSite,
			verbose,
			cliSelection,
			run,
			{ dryRun, review },
			( siteId ) => {
				if ( ! dryRun ) {
					stopReportingProgress = reportPullProgress( siteId, () => run.remoteSite?.id );
				}
			}
		);
	} catch ( error ) {
		pullError = error;
	} finally {
		stopReportingProgress();
		stopForwardingProgress();
	}

	if ( dryRun ) {
		if ( pullError !== undefined ) {
			throw pullError;
		}
		return undefined;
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
	{ dryRun, review }: PullFlags,
	onSiteLoaded: ( siteId: string ) => void
): Promise< void > {
	logger.reportStart( LoggerAction.LOAD_SITES, __( 'Loading site…' ) );
	const site = await getSiteByFolder( localPath );
	logger.reportSuccess( __( 'Site loaded' ) );
	run.siteId = site.id;
	onSiteLoaded( site.id );

	let identifier = remoteSite;
	let pickedConnected = false;
	if ( ! identifier ) {
		const connected = await connectedSites( 'wpcom', site.id );
		if ( connected.length ) {
			const chosen = await chooseConnectedSite( 'wpcom', connected );
			identifier = String( chosen.site.id );
			pickedConnected = chosen.picked;
		}
	}
	const sourceSite = await resolveSourceSite( identifier );
	if ( ! sourceSite ) {
		return;
	}
	run.remoteSite = sourceSite.wpComSite;
	const describePull = ( selection: Parameters< typeof describePullSelection >[ 0 ] ) =>
		describeTransfer( {
			direction: 'pull',
			provider: 'wpcom',
			localSiteName: site.name,
			remoteSite: sourceSite.wpComSite,
			items: describePullSelection( selection ),
		} );
	if ( dryRun ) {
		console.log( describePull( cliSelection ?? {} ) );
		return;
	}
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
						...REMAP_ARGS,
						`--state-dir=${ studioMetadata.stateDirectory }`,
						`--fs-root=${ studioMetadata.sitePath }`,
					],
					undefined,
					{ verboseCommands: verbose }
				);
			},
		} );
		if ( selection ) {
			assertRemoteContentDirectoryKnown( selection, reprintMetadata );
		}
		if (
			! selection ||
			( review &&
				! ( await review( describePull( selection ), {
					picked: pickedConnected || sourceSite.picked,
				} ) ) )
		) {
			console.log( __( 'Cancelled.' ) );
			return;
		}

		run.selection = classifySyncSelection( selection );

		await withSiteOperation( site.path, 'import', async () => {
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

			// Reprint downloads straight into the site folder, so every pull changes the site from
			// its first step. Windows refuses to move a folder while the site's server has a file in
			// it open, so the server stops first; the pull starts it again once it succeeds. A failed
			// pull leaves it stopped, as `studio site start` refuses a `pull-failed` site.
			const stopsServer = wasRunning && movesSiteFolders( plan );
			await startChangingSite(
				stopsServer ? __( 'Stopping WordPress server…' ) : __( 'Pulling site…' )
			);
			if ( stopsServer ) {
				try {
					await stopWordPressServer( site.id );
					await clearSiteLatestCliPid( site.id );
				} finally {
					await disconnectFromDaemon();
				}
				logger.reportSuccess( __( 'WordPress server stopped' ) );
				logger.reportStart( LoggerAction.UPDATE_SITE, __( 'Pulling site…' ) );
			}
			await downloadReprintPull( plan );
			run.failurePhase = 'local_import';
			await applyReprintPull( plan );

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

			logger.reportStart( LoggerAction.START_SITE, __( 'Starting WordPress server…' ) );

			await startPulledSite( site, logger, {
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
				`--fs-root=${ sessionMetadata.sitePath }`,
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
}

/**
 * Works out what a Reprint pull fetches. Reprint downloads straight into the site folder, with
 * the remote's wp-content at `<site>/wp-content`. The pull runs in two halves:
 * `downloadReprintPull` fetches the selected files and database, and `applyReprintPull` finishes
 * the site from them. Each step is a separate Reprint command, so a selection can skip the
 * database.
 */
export function planReprintPull(
	metadata: PullSession,
	apiUrl: string,
	verbose: boolean,
	isFirstPull: boolean,
	selection: PullSelection = {},
	reprintMetadata: ReprintMetadata = emptyReprintMetadata
): ReprintPullPlan {
	assertRemoteContentDirectoryKnown( selection, reprintMetadata );

	const pullsCore = ! canUseExistingCore(
		metadata.sitePath,
		reprintMetadata.sourceSite.wordpressVersion
	);

	return {
		metadata,
		apiUrl,
		verbose,
		isFirstPull,
		selection,
		sqlitePath: path.join( metadata.sitePath, 'wp-content', 'database', '.ht.sqlite' ),
		pullsCore,
		filesArgs: filesSelectionArgs( selection, pullsCore ),
	};
}

function runReprintStep( plan: ReprintPullPlan, progressLabel: string, args: string[] ) {
	return runReprintCommandUntilComplete( args, ( progress ) => logger.reportProgress( progress ), {
		progressLabel,
		verboseCommands: plan.verbose,
	} );
}

/**
 * Where the remote's files land in the site folder: its wp-content, with the plugins, mu-plugins
 * and uploads Reprint keeps with it, at `<site>/wp-content`. Reprint refuses a pull or merge whose
 * rules differ from the ones the earlier pull used, so every command that takes them passes these.
 */
const REMAP_ARGS = [ '--remap', ':wp-content:', ':fs-root:/wp-content' ];

/**
 * Where a first pull keeps the site's own wp-content while Reprint downloads the remote's in its
 * place. `merge-wp-content` then moves back what only the site had.
 */
function localWpContentDirectory( metadata: PullSession ): string {
	return path.join( metadata.technicalSiteDirectory, 'local-wp-content' );
}

/** Whether this pull downloads wp-content, and so merges the site's own into it on a first pull. */
function pullsWpContent( selection: PullSelection ): boolean {
	return ! selection.skipFiles && ! selection.databaseOnly;
}

/**
 * Whether a first pull moves the site's wp-content aside. The pulled copy has to win over a blank
 * install's, which `preserve-local` would keep, so it merges the site's back afterwards. A pull
 * that stopped after the move left the site's wp-content aside already.
 */
function parksWpContent( plan: ReprintPullPlan ): boolean {
	return (
		plan.isFirstPull &&
		pullsWpContent( plan.selection ) &&
		! fs.existsSync( localWpContentDirectory( plan.metadata ) ) &&
		fs.existsSync( path.join( plan.metadata.sitePath, 'wp-content' ) )
	);
}

function downloadsFiles( plan: ReprintPullPlan ): boolean {
	return (
		! plan.selection.skipFiles && plan.filesArgs.length > 0 && ! hasPulledFiles( plan.metadata )
	);
}

/** Whether the download sets the site's database aside, so the mirror doesn't delete it. */
function keepsDatabase( plan: ReprintPullPlan ): boolean {
	return (
		downloadsFiles( plan ) &&
		Boolean( plan.selection.skipDatabase ) &&
		fs.existsSync( plan.sqlitePath )
	);
}

/** Whether `downloadReprintPull` moves folders the site's running server may hold files open in. */
function movesSiteFolders( plan: ReprintPullPlan ): boolean {
	return parksWpContent( plan ) || keepsDatabase( plan );
}

/**
 * Renames inside the site folder, or between it and the pull's folder in `~/.studio`. Windows
 * refuses while another program, such as an editor, has a file in the folder open, so that failure
 * names `folder` and says what to close.
 */
function renameInSiteFolder( from: string, to: string, folder: string ): void {
	try {
		fs.renameSync( from, to );
	} catch ( error ) {
		const code = ( error as NodeJS.ErrnoException ).code;
		if ( code === 'EXDEV' ) {
			// The site is on another volume than `~/.studio`, such as an external disk.
			moveAcrossVolumes( from, to );
			return;
		}
		if ( code === 'EPERM' || code === 'EBUSY' || code === 'EACCES' ) {
			throw new LoggerError(
				sprintf(
					/* translators: %s: a folder inside the local site's folder */
					__(
						'Could not move %s. Another program may have a file in it open: close any editor, terminal or file browser using the site folder, then run the pull again.'
					),
					folder
				)
			);
		}
		throw error;
	}
}

/**
 * Moves `from` to `to` on another volume. The copy completes beside `to` before it takes that name,
 * and `from` is deleted only after, so a move that stops partway loses nothing. Links are copied
 * as links: wp-content holds relative ones into the pulled `wordpress` tree.
 */
function moveAcrossVolumes( from: string, to: string ): void {
	const partial = `${ to }.partial`;
	fs.rmSync( partial, { recursive: true, force: true } );
	fs.cpSync( from, partial, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true } );
	fs.renameSync( partial, to );
	fs.rmSync( from, { recursive: true, force: true } );
}

/**
 * Fetches the selected files and database into the site folder. A later pull keeps the files the
 * user added locally since, like a theme in progress, which a mirror would delete.
 */
export async function downloadReprintPull( plan: ReprintPullPlan ): Promise< void > {
	const { metadata, apiUrl, selection, sqlitePath, filesArgs } = plan;

	if ( parksWpContent( plan ) ) {
		const siteWpContent = path.join( metadata.sitePath, 'wp-content' );
		const localWpContent = localWpContentDirectory( metadata );
		fs.mkdirSync( path.dirname( localWpContent ), { recursive: true } );
		renameInSiteFolder( siteWpContent, localWpContent, siteWpContent );
	}

	if ( downloadsFiles( plan ) ) {
		const pullFiles = () =>
			runReprintStep( plan, __( 'Pulling files' ), [
				'pull-files',
				apiUrl,
				...filesArgs,
				...REMAP_ARGS,
				'--mode=mirror',
				'--on-fs-root-nonempty=preserve-local',
				'--exclude-host-plugins',
				'--no-adaptive',
				...reprintKeyArgs(),
				`--state-dir=${ metadata.stateDirectory }`,
				`--fs-root=${ metadata.sitePath }`,
			] );
		// A mirror deletes the files a previous pull brought in that the remote no longer has, the
		// local database among them.
		await ( keepsDatabase( plan )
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
			'--exclude-host-plugins',
			'--no-adaptive',
			...reprintKeyArgs(),
			`--state-dir=${ metadata.stateDirectory }`,
			`--fs-root=${ metadata.sitePath }`,
		] );
	}
}

/** Finishes the site from what `downloadReprintPull` fetched. */
export async function applyReprintPull( plan: ReprintPullPlan ): Promise< void > {
	const { metadata, apiUrl, selection, pullsCore } = plan;

	// Brings back the plugins, themes and uploads only the site had before its first pull. Where
	// both have the same entry the pulled copy wins, and the site's is dropped with the folder.
	const localWpContent = localWpContentDirectory( metadata );
	if ( fs.existsSync( localWpContent ) ) {
		fs.mkdirSync( path.join( metadata.sitePath, 'wp-content' ), { recursive: true } );
		await runReprintStep( plan, __( 'Merging local content' ), [
			'merge-wp-content',
			apiUrl,
			`--from=${ localWpContent }`,
			...REMAP_ARGS,
			`--state-dir=${ metadata.stateDirectory }`,
			`--fs-root=${ metadata.sitePath }`,
		] );
		fs.rmSync( localWpContent, { recursive: true, force: true } );
	}

	if ( pullsCore && ! selection.skipFiles ) {
		placePulledCore( metadata );
	}

	// The merge keeps the remote's wp-content/db.php, such as Query Monitor's, over the blank
	// install's, and the pulled site starts without the check `studio site start` runs.
	if ( ! selection.skipFiles ) {
		await keepSqliteIntegrationUpdated( metadata.sitePath );
	}

	logger.reportSuccess( __( 'Site pulled' ) );
}

/** Core files a WordPress install keeps next to wp-content; wp-config.php is the site's own. */
const CORE_ENTRY =
	/^(wp-admin|wp-includes|index\.php|xmlrpc\.php|license\.txt|readme\.html|wp-(?!config\.php$)[^/]+\.php)$/;

/**
 * Moves the WordPress core the pull downloaded over the site's own. Reprint has no rule that
 * places core at the site root, so it lands at the remote's ABSPATH inside the site folder, such
 * as `<site>/wordpress/core/<version>` on WordPress.com.
 */
function placePulledCore( metadata: PullSession ): void {
	const pulledCore = findPulledCore( metadata.sitePath );
	if ( ! pulledCore ) {
		throw new LoggerError( __( 'The pulled WordPress core is incomplete.' ) );
	}
	for ( const name of fs.readdirSync( pulledCore ) ) {
		if ( ! CORE_ENTRY.test( name ) ) {
			continue;
		}
		const target = path.join( metadata.sitePath, name );
		fs.rmSync( target, { recursive: true, force: true } );
		renameInSiteFolder( path.join( pulledCore, name ), target, target );
	}
	// Removes the pulled core folder and the parents it leaves empty.
	fs.rmSync( pulledCore, { recursive: true, force: true } );
	for (
		let directory = path.dirname( pulledCore );
		directory !== metadata.sitePath && fs.readdirSync( directory ).length === 0;
		directory = path.dirname( directory )
	) {
		fs.rmdirSync( directory );
	}
}

function findPulledCore( sitePath: string ): string | undefined {
	const search = ( directory: string, depth: number ): string | undefined => {
		for ( const entry of fs.readdirSync( directory, { withFileTypes: true } ) ) {
			if ( ! entry.isDirectory() || ( depth === 0 && CORE_ENTRY.test( entry.name ) ) ) {
				continue;
			}
			if ( depth === 0 && entry.name === 'wp-content' ) {
				continue;
			}
			const child = path.join( directory, entry.name );
			if ( fs.existsSync( path.join( child, 'wp-includes', 'version.php' ) ) ) {
				return child;
			}
			if ( depth < 5 ) {
				const found = search( child, depth + 1 );
				if ( found ) {
					return found;
				}
			}
		}
		return undefined;
	};
	return search( sitePath, 0 );
}

/** Reprint's selector for the WordPress core the remote runs, and only that version. */
const WP_CORE = ':wp-core:';

/**
 * The `pull-files` arguments that select what to pull. A full pull never takes the remote's
 * wp-config.php, so the site keeps its own. A database-only pull of a site whose core already
 * matches selects nothing, and pulls no files.
 */
function filesSelectionArgs( selection: PullSelection, pullsCore: boolean ): string[] {
	const core = pullsCore ? [ WP_CORE ] : [];
	if ( selection.databaseOnly || selection.fileOnlyPaths?.length ) {
		return [ ...core, ...( selection.fileOnlyPaths ?? [] ) ].map(
			( onlyPath ) => `--only=${ onlyPath }`
		);
	}
	return [ ':wp-content:', ...core ].map( ( selector ) => `--include=${ selector }` );
}

/**
 * Refuses a pull that selects every file when Reprint's preflight didn't report the remote's
 * wp-content directory. Reprint reports it only once it has loaded WordPress and its database on
 * the remote. Without it the pull can't be limited to wp-content and core, and would take every
 * file on the remote, its wp-config.php with the production credentials among them.
 */
function assertRemoteContentDirectoryKnown(
	selection: PullSelection,
	reprintMetadata: ReprintMetadata
): void {
	const selectsEveryFile =
		! selection.skipFiles && ! selection.databaseOnly && ! selection.fileOnlyPaths?.length;
	if ( selectsEveryFile && ! reprintMetadata.sourceSite.contentDirectory ) {
		throw new LoggerError(
			__(
				"Could not determine the remote site's wp-content directory, so its files cannot be pulled. WordPress or its database could not be loaded on the remote site. Check that the remote site works, then try again."
			)
		);
	}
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
			renameInSiteFolder( keptDirectory, databaseDirectory, databaseDirectory );
		}
	};
	restore();
	if ( fs.existsSync( databaseDirectory ) ) {
		renameInSiteFolder( databaseDirectory, keptDirectory, databaseDirectory );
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
