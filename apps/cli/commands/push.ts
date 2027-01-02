import fs from 'fs';
import os from 'os';
import path from 'path';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { createDeployIgnoreFilter } from '@studio/common/lib/deploy-ignore';
import { formatProgressLabel } from '@studio/common/lib/progress-label';
import { forgetRejectedConfig, readFreshProviderConfig } from '@studio/common/lib/provider-config';
import { getRemoteSites, recordRemoteSitePublish } from '@studio/common/lib/remote-sites';
import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { getLatestLinkedPreview, getPreviewPublishWarning } from '@studio/common/lib/snapshots';
import {
	buildSyncEventProps,
	classifySyncSelection,
} from '@studio/common/lib/sync/build-sync-event-props';
import { SYNC_IGNORE_DEFAULTS } from '@studio/common/lib/sync/constants';
import {
	checkLiveChanges,
	getChangedDuringPushMessage,
	LIVE_CHANGED_CODE,
	type LiveChangesMessage,
} from '@studio/common/lib/sync/live-changes';
import { getPushUsersWarning, pushesDatabase } from '@studio/common/lib/sync/push-warnings';
import { withRemoteEnvironment } from '@studio/common/lib/sync/remote-environment';
import { categorizePath } from '@studio/common/lib/sync/tree-utils';
import { SyncCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { SyncOption } from '@studio/common/types/sync';
import {
	getProvider,
	getProviderSites,
	LiveChangedError,
	parseRemoteSite,
	type ProviderConfigs,
	type ProviderSites,
	type PushContent,
	type PushStatus,
	type SitesProviderId,
} from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __, sprintf } from '@wordpress/i18n';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { getExporter } from 'cli/lib/import-export/export/export-manager';
import { ExportOptions } from 'cli/lib/import-export/export/types';
import { confirm, select } from 'cli/lib/prompts';
import { connectInTerminal } from 'cli/lib/providers';
import { withSiteOperation } from 'cli/lib/site-operations';
import { getSiteVersion } from 'cli/lib/site-versions';
import { getSnapshotsFromConfig } from 'cli/lib/snapshots';
import { assertRunsOnSqlite } from 'cli/lib/mysql';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { exportStaticContent } from 'cli/lib/static-content';
import { syncedSite } from '@studio/common/lib/sync/synced-site';
import { exitOnCancel, onCancel, reportSyncActivity } from 'cli/lib/sync-activity';
import { fetchSyncableSites, toLoggerError } from 'cli/lib/sync-api';
import { selectSyncItemsForPush } from 'cli/lib/sync-selector';
import {
	chooseConnectedSite,
	connectedSites,
	findRemoteSite,
	findSyncSiteByIdentifier,
	pickSyncSite,
	resolveFormConnectedSite,
	type ResolvedSite,
} from 'cli/lib/sync-site-picker';
import {
	describeSyncOptions,
	describeTransfer,
	reviewInTerminal,
	type ReviewTransfer,
} from 'cli/lib/sync-review';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { findFailureCode } from 'cli/lib/utils';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { Logger, LoggerError } from 'cli/logger';
import { handleExportEvents } from './export';
import type {
	SyncEventProps,
	SyncSelectionProps,
} from '@studio/common/lib/sync/build-sync-event-props';
import type { SyncFailurePhase } from '@studio/common/lib/sync/classify-sync-failure';
import type { PushPhase, SyncSite } from '@studio/common/types/sync';
import type { builder } from 'cli/commands/push.command';
import type { CommandArgs } from 'cli/types';

const defaultLogger = new Logger< LoggerAction >();

type RemoteSite = ProviderSites[ SitesProviderId ];
type Config = ProviderConfigs[ SitesProviderId ];

class LiveChangesPushError extends LoggerError {
	readonly summary: string;

	constructor( { message, summary }: LiveChangesMessage ) {
		super( message, undefined, LIVE_CHANGED_CODE );
		this.summary = summary;
	}
}

/**
 * Pushes the local site to a remote site on any provider. The provider's descriptor says what it
 * receives, the site's WordPress archive or a static export of its pages; reporting the progress
 * to the Studio apps, recording the result in Tracks, cleaning up after a cancel and remembering
 * the connection work the same for every provider.
 */
export async function runCommand(
	siteFolder: string,
	syncOptions?: SyncOption[],
	remoteSiteIdentifier?: string,
	logger: Logger< LoggerAction > = defaultLogger,
	flags: PushFlags = {}
): Promise< RemoteSite | undefined > {
	const startedAt = Date.now();
	const { provider, identifier } = parseRemoteSite( remoteSiteIdentifier );
	// The remote site is only known part-way through, but the setup steps before
	// it (auth, site load, remote-site fetch) can fail too — `runPush` reports the
	// site back through this ref so those failures are still recorded, just with
	// `sync_type: unknown`.
	const pushed: PushOutcome = {
		provider,
		selection: syncOptions
			? classifySyncSelection( {
					optionsToSync: syncOptions,
					specificSelectionPaths: flags.includeOnly,
			  } )
			: undefined,
	};
	const settled = { direction: 'push' as const, provider };

	try {
		await runPush( siteFolder, syncOptions, flags, identifier, logger, pushed );
	} catch ( error ) {
		if ( flags.dryRun ) {
			throw error;
		}
		if ( pushed.siteId ) {
			await reportSyncActivity( pushed.siteId, {
				kind: 'error',
				...settled,
				remoteSiteId: pushed.remoteSite?.id,
				message: error instanceof Error ? error.message : String( error ),
				...( error instanceof LoggerError && error.code ? { code: error.code } : {} ),
				...( error instanceof LiveChangesPushError ? { summary: error.summary } : {} ),
			} );
		}
		await recordSyncPushEvent(
			siteFolder,
			buildSyncEventProps( {
				startedAt,
				provider,
				site: pushed.remoteSite,
				selection: pushed.selection,
				error,
				hint: { code: findFailureCode( error ), phase: pushed.failurePhase },
			} )
		);
		throw error;
	}

	if ( flags.dryRun ) {
		return undefined;
	}
	if ( pushed.siteId ) {
		await reportSyncActivity( pushed.siteId, {
			...settled,
			remoteSiteId: pushed.remoteSite?.id,
			...( pushed.launchError
				? { kind: 'error', message: pushed.launchError }
				: pushed.completed
				? { kind: 'success' }
				: { kind: 'cancelled' } ),
		} );
	}
	// Backing out of the site picker or the item selector returns without
	// completing — a cancel, which emits nothing.
	if ( pushed.completed ) {
		await recordSyncPushEvent(
			siteFolder,
			buildSyncEventProps( {
				startedAt,
				provider,
				site: pushed.remoteSite,
				selection: pushed.selection,
			} )
		);
	}
	return pushed.completed ? pushed.remoteSite : undefined;
}

type PushFlags = {
	includeOnly?: string[];
	overwriteLiveChanges?: boolean;
	// Asks whether to replace what changed on the live site. Without it, the push refuses.
	confirmOverwriteLiveChanges?: ( message: string ) => Promise< boolean >;
	// Says what the push would do, then stops before changing anything.
	dryRun?: boolean;
	review?: ReviewTransfer;
};
type PushOutcome = {
	provider: SitesProviderId;
	selection?: SyncSelectionProps;
	siteId?: string;
	remoteSite?: RemoteSite;
	completed?: boolean;
	launchError?: string;
	// The step a failure is attributed to when its error names no cause of its own.
	failurePhase?: SyncFailurePhase;
};

// Each remote step's label, and where it starts and how much it spans of the overall progress.
const PUSH_PROGRESS: Record< PushStatus[ 'phase' ], [ () => string, number, number ] > = {
	uploading: [ () => __( 'Uploading archive…' ), 20, 20 ],
	waitingForRemote: [ () => __( 'Waiting for another update to the live site to finish…' ), 40, 0 ],
	creatingRemoteBackup: [ () => __( 'Backing up remote site…' ), 40, 20 ],
	applyingChanges: [ () => __( 'Applying changes…' ), 60, 35 ],
	finishing: [ () => __( 'Almost there…' ), 99, 0 ],
	launching: [ () => __( 'Launching site…' ), 99, 0 ],
};

const FAILURE_PHASES: Record< PushPhase, SyncFailurePhase > = {
	creatingBackup: 'local_export',
	startingSite: 'local_export',
	generatingStaticSite: 'local_export',
	stoppingSite: 'local_export',
	uploading: 'upload',
	waitingForRemote: 'remote_import',
	creatingRemoteBackup: 'remote_backup',
	applyingChanges: 'remote_import',
	finishing: 'remote_import',
	launching: 'remote_import',
};

async function runPush(
	siteFolder: string,
	syncOptions: SyncOption[] | undefined,
	{ includeOnly, overwriteLiveChanges, confirmOverwriteLiveChanges, dryRun, review }: PushFlags,
	identifier: string | undefined,
	logger: Logger< LoggerAction >,
	pushed: PushOutcome
): Promise< void > {
	const { provider } = pushed;
	const sites = getProviderSites( provider );
	const services = getProviderServices( provider );
	const service = services.sites!;
	const config = await requireConfig( provider );

	logger.reportStart( LoggerAction.LOAD_SITES, __( 'Loading site…' ) );
	const site = await getSiteByFolder( siteFolder );
	logger.reportSuccess( __( 'Site loaded' ) );
	if ( sites.content === 'static' ) {
		assertRunsOnSqlite( site.path );
	}
	if ( syncOptions && includeOnly?.length ) {
		assertIncludeOnlyPathsExist( site.path, includeOnly );
	}
	pushed.siteId = site.id;
	const reportPhase = ( phase?: PushPhase, progress?: number ) => {
		if ( phase ) {
			pushed.failurePhase = FAILURE_PHASES[ phase ];
		}
		if ( dryRun ) {
			return;
		}
		void reportSyncActivity( site.id, {
			kind: 'pending',
			direction: 'push',
			provider,
			remoteSiteId: pushed.remoteSite?.id,
			...( phase ? { phase } : {} ),
			...( progress === undefined ? {} : { progress: Math.round( progress ) } ),
		} );
	};
	reportPhase();

	const resolved = await forgetRejectedConfig( provider, () =>
		provider === 'wpcom'
			? resolveWpcomSite( ( config as { token: string } ).token, site.id, identifier, logger )
			: resolveRemoteSite( provider, config, site, identifier, logger )
	);
	if ( ! resolved ) {
		return;
	}
	const remoteSite = resolved.site;
	pushed.remoteSite = remoteSite;
	reportPhase();

	if ( sites.previews ) {
		try {
			await warnIfPreviewIsBehind( site, Number( remoteSite.id ), logger );
		} catch {
			// A preview comparison is advisory.
		}
	}

	let optionsToSync: SyncOption[] = [ 'all' ];
	let specificSelectionPaths: string[] | undefined;

	if ( ! sites.selective ) {
		// The whole site, whatever was asked.
	} else if ( syncOptions ) {
		optionsToSync = syncOptions;
		specificSelectionPaths = includeOnly;
	} else {
		const selection = await selectSyncItemsForPush( site.path );
		if ( ! selection ) {
			return;
		}
		optionsToSync = selection.optionsToSync;
		specificSelectionPaths = selection.specificSelectionPaths;
	}

	pushed.selection ??= classifySyncSelection( { optionsToSync, specificSelectionPaths } );
	if ( sites.content === 'archive' && pushesDatabase( optionsToSync ) ) {
		logger.reportWarning( getPushUsersWarning() );
	}

	const summary = describeTransfer( {
		direction: 'push',
		provider,
		localSiteName: site.name,
		remoteSite,
		items:
			sites.content === 'static'
				? __( 'pages' )
				: describeSyncOptions( optionsToSync, specificSelectionPaths ),
	} );
	if ( dryRun ) {
		console.log( summary );
		return;
	}
	if ( review && ! ( await review( summary, { picked: resolved.picked } ) ) ) {
		return;
	}

	const replacesDatabase = sites.content !== 'static' && pushesDatabase( optionsToSync );
	// Set when nothing had changed, so the push stops for what changes while it runs. One told to
	// replace live changes goes on: a busy shop would never let it finish.
	let unchangedAt: string | undefined;
	if ( replacesDatabase && ! overwriteLiveChanges ) {
		const checkedAt = new Date().toISOString();
		const answer = await confirmLiveChanges(
			provider,
			config,
			site.id,
			remoteSite,
			logger,
			confirmOverwriteLiveChanges
		);
		if ( ! answer ) {
			return;
		}
		unchangedAt = answer === 'unchanged' ? checkedAt : undefined;
	}

	if ( sites.content !== 'static' ) {
		logger.reportStart(
			LoggerAction.INSTALL_SQLITE,
			__( 'Setting up SQLite integration, if needed…' )
		);
		await keepSqliteIntegrationUpdated( siteFolder );
		logger.reportSuccess( __( 'SQLite integration configured as needed' ) );
		reportPhase( 'creatingBackup' );
	}
	const tempDir = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-sync' ) );
	const removeTempDir = () => fs.promises.rm( tempDir, { recursive: true, force: true } );
	const forgetTempDir = onCancel( removeTempDir );

	try {
		let localVersionId: string | null = null;
		const captureVersion = async () => {
			if ( ! optionsToSync.includes( 'all' ) || specificSelectionPaths?.length ) return;
			try {
				localVersionId = await getSiteVersion( site.id, site.path );
			} catch {
				/* Comparison must not block publishing. */
			}
		};
		let content: PushContent;
		if ( sites.content === 'static' ) {
			// Starting a stopped site can update its files. Capture the version after startup
			// and before rendering the static pages.
			content = await exportStaticContent(
				site.path,
				remoteSite.url,
				path.join( tempDir, 'site' ),
				captureVersion,
				reportPhase
			);
		} else {
			await captureVersion();
			content = await exportArchive(
				provider,
				site,
				tempDir,
				optionsToSync,
				specificSelectionPaths,
				logger
			);
		}
		const uploadLabel =
			content.kind === 'archive' ? __( 'Uploading archive…' ) : __( 'Uploading files…' );

		// Push progress: Export (0-20%) → Upload (20-40%) → Remote backup (40-60%) → Import (60-99%) → Done (100%)

		// Suppress DEP0169 warning from tus-js-client's internal use of url.parse()
		const originalEmit = process.emit.bind( process );
		// @ts-expect-error Overriding process.emit to filter deprecation warnings
		process.emit = ( event: string, ...args: unknown[] ) => {
			if ( event === 'warning' && ( args[ 0 ] as { code?: string } )?.code === 'DEP0169' ) {
				return false;
			}
			return ( originalEmit as ( ...a: any[] ) => boolean )( event, ...args );
		};

		const abortUpload = new AbortController();
		let uploading = true;
		let lastReported = '';
		let lastProgressLabel = '';
		let cancelCount = 0;
		const onSigint = () => {
			cancelCount++;
			if ( cancelCount === 1 ) {
				console.error(
					__( 'Press Ctrl+C again to cancel. The upload cannot be safely cancelled mid-transfer.' )
				);
			} else if ( uploading ) {
				abortUpload.abort( new Error( 'Upload aborted' ) );
				logger.reportError( new LoggerError( __( 'Upload cancelled' ) ) );
			}
		};
		process.on( 'SIGINT', onSigint );

		// When the live database became the pushed one. Counting from the push's start would take the
		// local edits it sent for live ones.
		let wentLiveAt: number | undefined;
		const launchAfterPush = 'launchAfterPush' in remoteSite && remoteSite.launchAfterPush;
		logger.reportStart( LoggerAction.UPLOAD, formatProgressLabel( uploadLabel, 20 ) );
		try {
			const result = await forgetRejectedConfig( provider, () =>
				service.push(
					config,
					remoteSite,
					content,
					{
						optionsToSync,
						specificSelectionPaths,
						launchAfterPush,
						unchangedAt,
						renewConfig: () => readFreshProviderConfig( services ),
					},
					( { phase, progress } ) => {
						if ( phase === 'finishing' ) {
							wentLiveAt ??= Date.now();
						}
						const reported = `${ phase }:${ progress === undefined ? '' : Math.round( progress ) }`;
						// The upload reports every chunk; the remote steps report every poll, which a
						// Studio app that restarts or reloads needs to show the push again.
						if ( phase !== 'uploading' || reported !== lastReported ) {
							reportPhase( phase, progress );
						}
						lastReported = reported;
						uploading = phase === 'uploading';
						const [ label, start, span ] = PUSH_PROGRESS[ phase ];
						const progressLabel = formatProgressLabel(
							phase === 'uploading' ? uploadLabel : label(),
							Math.round( start + ( ( progress ?? 0 ) / 100 ) * span )
						);
						if ( progressLabel !== lastProgressLabel ) {
							logger.reportProgress( progressLabel );
						}
						lastProgressLabel = progressLabel;
					},
					abortUpload.signal
				)
			);
			pushed.launchError = result?.launchError;
			if ( launchAfterPush && ! pushed.launchError ) {
				( remoteSite as SyncSite ).launchAfterPush = false;
			}
		} catch ( error ) {
			if ( error instanceof LiveChangedError ) {
				throw new LiveChangesPushError(
					getChangedDuringPushMessage( remoteSite.name, error.changes )
				);
			}
			throw toLoggerError( error, __( 'Push failed' ) );
		} finally {
			process.removeListener( 'SIGINT', onSigint );
			process.emit = originalEmit;
		}

		// Remember this connection so future push/pull runs (and the Desktop UI)
		// can surface it without re-selecting from the full site list.
		try {
			if ( ! pushed.launchError ) {
				await recordRemoteSitePublish(
					provider,
					site.id,
					remoteSite,
					localVersionId,
					replacesDatabase ? wentLiveAt ?? Date.now() : undefined
				);
			}
		} catch ( error ) {
			throw toLoggerError( error, __( 'Failed to save connected site' ) );
		}

		logger.reportSuccess(
			withRemoteEnvironment(
				sprintf( __( 'Successfully pushed to %1$s (%2$s)' ), remoteSite.name, remoteSite.url ),
				remoteSite
			)
		);
		if ( pushed.launchError ) {
			logger.reportError( new LoggerError( pushed.launchError ), false );
		}
		pushed.completed = true;
	} finally {
		forgetTempDir();
		await removeTempDir();
	}
}

/**
 * Pushing the database replaces the live one, so what changed live since the last pull or push
 * would be lost. When something did, asks with `confirm` when given one, and otherwise refuses
 * with `LIVE_CHANGED_CODE` so the caller can ask and push again with `overwriteLiveChanges`.
 * Resolves false when the user declines. A failed check counts as a change; a site never synced
 * has nothing to compare with, so the push goes on. Resolves 'unchanged' when the live site was checked
 * and had no changes.
 */
async function confirmLiveChanges(
	provider: SitesProviderId,
	config: Config,
	localSiteId: string,
	remoteSite: RemoteSite,
	logger: Logger< LoggerAction >,
	confirmOverwrite: PushFlags[ 'confirmOverwriteLiveChanges' ]
): Promise< boolean | 'unchanged' > {
	const service = getProviderServices( provider ).sites!;
	if ( ! service.liveChanges ) {
		return true;
	}
	const connection = ( await getRemoteSites( provider, localSiteId ) ).find(
		( candidate ) => String( candidate.id ) === String( remoteSite.id )
	);
	logger.reportStart(
		LoggerAction.CHECK_LIVE_CHANGES,
		__( 'Checking the live site for changes…' )
	);
	const check = await checkLiveChanges( {
		connection,
		siteName: remoteSite.name,
		fetchChanges: ( since ) => service.liveChanges!( config as never, remoteSite as never, since ),
	} );
	if ( check.kind === 'skipped' ) {
		logger.spinner.stop();
		return true;
	}
	if ( check.kind === 'unchanged' ) {
		logger.reportSuccess( __( 'No changes on the live site since your last sync' ) );
		return 'unchanged';
	}
	logger.spinner.stop();
	if ( confirmOverwrite ) {
		return confirmOverwrite( check.message );
	}
	throw new LiveChangesPushError( check );
}

// The provider's config. In a terminal, offers to sign in to WordPress.com, or to connect a
// provider that connects with a device sign-in.
/**
 * Says so when the latest preview of the WordPress.com site was made from another version of this
 * local site: publishing sends the site as it is now, including changes that preview didn't show.
 */
async function warnIfPreviewIsBehind(
	site: { id: string; path: string },
	remoteSiteId: number,
	logger: Logger< LoggerAction >
): Promise< void > {
	const token = await readAuthToken();
	if ( ! token ) {
		return;
	}
	const preview = getLatestLinkedPreview(
		await getSnapshotsFromConfig( token.id ),
		site.id,
		remoteSiteId
	);
	if (
		preview?.versionId &&
		( await getSiteVersion( site.id, site.path ) ) !== preview.versionId
	) {
		logger.reportWarning( getPreviewPublishWarning( preview ) );
	}
}

async function requireConfig( provider: SitesProviderId ): Promise< Config > {
	if ( provider === 'wpcom' ) {
		return { token: ( await requireAuthToken( 'auth' ) ).accessToken } as Config;
	}
	const { label, account } = getProvider( provider );
	const config = await readFreshProviderConfig( getProviderServices( provider ) );
	if ( config || ! account ) {
		return config as Config;
	}
	if (
		! process.stdin.isTTY ||
		! ( await confirm( { message: sprintf( __( 'Connect %s now?' ), label ) } ) )
	) {
		throw new LoggerError(
			sprintf( __( 'Connect %s first.' ), label ),
			undefined,
			'auth_required'
		);
	}
	await connectInTerminal( provider );
	return ( await readFreshProviderConfig( getProviderServices( provider ) ) )!;
}

async function resolveWpcomSite(
	token: string,
	localSiteId: string,
	identifier: string | undefined,
	logger: Logger< LoggerAction >
): Promise< ResolvedSite< SyncSite > | undefined > {
	logger.reportStart( LoggerAction.FETCH_REMOTE_SITES, __( 'Fetching WordPress.com sites…' ) );
	const remoteSites = await fetchSyncableSites( token );
	logger.spinner.stop();

	const remoteSite = identifier
		? findSyncSiteByIdentifier( remoteSites, identifier )
		: await pickSyncSite( remoteSites, __( 'Select a site to push to' ) );
	if ( ! remoteSite ) {
		return undefined;
	}
	const connection = ( await getRemoteSites( 'wpcom', localSiteId ) ).find(
		( connected ) => connected.id === remoteSite.id
	);
	return {
		site: connection?.launchAfterPush ? { ...remoteSite, launchAfterPush: true } : remoteSite,
		picked: ! identifier,
	};
}

const NEW_SITE = Symbol( 'new-site' );

/**
 * A provider's site to push to: the one `identifier` names (its ID or URL), the local site's
 * connected one (`chooseConnectedSite`), or, in a terminal, one the user picks or creates.
 */
async function resolveRemoteSite(
	provider: SitesProviderId,
	config: Config,
	site: { id: string; name: string },
	identifier: string | undefined,
	logger: Logger< LoggerAction >
): Promise< ResolvedSite< RemoteSite > | undefined > {
	if ( getProviderSites( provider ).connect ) {
		return resolveFormConnectedSite( provider, site.id, identifier, logger );
	}

	const { label } = getProvider( provider );
	const service = getProviderServices( provider ).sites!;
	logger.reportStart(
		LoggerAction.FETCH_REMOTE_SITES,
		sprintf( __( 'Fetching %s sites…' ), label )
	);
	let remoteSites: RemoteSite[];
	try {
		remoteSites = await service.list( config );
	} catch ( error ) {
		throw toLoggerError( error, sprintf( __( 'Failed to load your %s sites' ), label ) );
	}
	logger.spinner.stop();

	if ( identifier ) {
		const remoteSite = findRemoteSite( remoteSites, identifier );
		if ( ! remoteSite ) {
			throw new LoggerError( sprintf( __( 'No site found matching "%s"' ), identifier ) );
		}
		const issue = getProviderSites( provider ).issue?.( remoteSite, 'push' );
		if ( issue ) {
			throw new LoggerError( issue );
		}
		return { site: remoteSite, picked: false };
	}

	const connected = await connectedSites( provider, site.id );
	if ( connected.length ) {
		// A site's address can change after it was connected, such as when a Space is renamed.
		return chooseConnectedSite(
			provider,
			getProviderSites( provider ).withDetails?.( connected, remoteSites ) ?? connected
		);
	}

	if ( ! process.stdin.isTTY ) {
		throw new LoggerError(
			sprintf( __( 'Choose a site with `--remote-site %s:<site>` (its ID or URL).' ), provider )
		);
	}
	const choice = await select< RemoteSite | typeof NEW_SITE >( {
		message: __( 'Select a site to push to' ),
		choices: [
			...( service.create
				? [ { name: sprintf( __( 'New site "%s"' ), site.name ), value: NEW_SITE } as const ]
				: [] ),
			...remoteSites.map( ( remoteSite ) => ( {
				name: `${ remoteSite.name } (${ remoteSite.url })`,
				value: remoteSite,
			} ) ),
		],
	} );
	if ( choice !== NEW_SITE ) {
		return { site: choice, picked: true };
	}
	try {
		const created = await forgetRejectedConfig( provider, () =>
			service.create!( config, { name: site.name } )
		);
		return { site: created, picked: true };
	} catch ( error ) {
		throw toLoggerError( error, sprintf( __( 'Failed to create the %s site' ), label ) );
	}
}

// The exporter skips a selected path that isn't there, so a mistyped one would push nothing and
// still succeed.
function assertIncludeOnlyPathsExist( sitePath: string, includeOnly: string[] ) {
	const exists = ( item: string ) => fs.existsSync( path.join( sitePath, 'wp-content', item ) );
	const missing = includeOnly.filter( ( item ) => ! exists( item ) );
	if ( ! missing.length ) {
		return;
	}
	const described = missing.map( ( item ) => {
		const suggestion = [
			item.replace( /^\/?wp-content\//, '' ),
			...[ 'themes', 'plugins', 'mu-plugins', 'uploads' ].map( ( dir ) =>
				path.posix.join( dir, item )
			),
		].find( ( candidate ) => candidate !== item && exists( candidate ) );
		return suggestion ? sprintf( __( '%1$s (did you mean %2$s?)' ), item, suggestion ) : item;
	} );
	throw new LoggerError(
		sprintf(
			__(
				'Nothing to push at these --include-only paths: %s. Paths are relative to wp-content, such as themes/my-theme.'
			),
			described.join( ', ' )
		),
		undefined,
		'local_export'
	);
}

// The wp-content entries `optionsToSync` picks. A push over SSH applies everything in the archive, so
// the archive must hold only what was asked for.
function selectWpContentEntries( sitePath: string, optionsToSync: SyncOption[] ): string[] {
	return fs
		.readdirSync( path.join( sitePath, 'wp-content' ) )
		.filter( ( entry ) => optionsToSync.includes( categorizePath( entry ) ) );
}

async function exportArchive(
	provider: SitesProviderId,
	site: Awaited< ReturnType< typeof getSiteByFolder > >,
	tempDir: string,
	optionsToSync: SyncOption[],
	specificSelectionPaths: string[] | undefined,
	logger: Logger< LoggerAction >
): Promise< PushContent > {
	const archivePath = path.join( tempDir, `push-${ site.id }-${ Date.now() }.tar.gz` );

	const includes: ExportOptions[ 'includes' ] = optionsToSync.includes( 'all' )
		? { database: true, wpContent: true }
		: {
				database: optionsToSync.includes( 'sqls' ),
				wpContent:
					optionsToSync.includes( 'uploads' ) ||
					optionsToSync.includes( 'plugins' ) ||
					optionsToSync.includes( 'themes' ) ||
					optionsToSync.includes( 'contents' ),
		  };

	const exportPaths =
		! specificSelectionPaths?.length && includes.wpContent && ! optionsToSync.includes( 'all' )
			? selectWpContentEntries( site.path, optionsToSync )
			: specificSelectionPaths;

	const deployIgnore = await createDeployIgnoreFilter( site.path, SYNC_IGNORE_DEFAULTS );

	const exporter = await getExporter( {
		site,
		backupFile: archivePath,
		includes,
		phpVersion: site.phpVersion,
		splitDatabaseDumpByTable: true,
		specificSelectionPaths: exportPaths,
		ignoreFilter: deployIgnore,
		excludeWpConfig: true,
	} );

	if ( ! exporter ) {
		throw new LoggerError(
			__( 'No suitable exporter found for the provided backup file' ),
			undefined,
			'local_export'
		);
	}

	handleExportEvents( exporter, logger );
	await withSiteOperation( site.path, 'export', () => exporter.export() );

	const size = fs.statSync( archivePath ).size;
	const maxPushSize = getProviderSites( provider ).maxPushSize;
	if ( maxPushSize && size > maxPushSize ) {
		throw new LoggerError(
			sprintf(
				__(
					'The archive exceeds the %d GB size limit. Please reduce the size of your site and try again.'
				),
				Math.round( maxPushSize / 1024 ** 3 )
			),
			undefined,
			'size_limit'
		);
	}
	return {
		kind: 'archive',
		file: fs.createReadStream( archivePath ),
		name: path.basename( archivePath ),
		size,
	};
}

async function recordSyncPushEvent( siteFolder: string, props: SyncEventProps ): Promise< void > {
	try {
		await recordTracksEvent( TRACKS_EVENTS.SYNC_PUSH, {
			...props,
			...( await getSiteTracksProps( { siteFolder } ) ),
		} );
	} catch {
		// Best-effort telemetry — never block or fail the push.
	}
}

async function confirmInTerminal( message: string ): Promise< boolean > {
	defaultLogger.reportWarning( message );
	return confirm( { message: __( 'Overwrite the changes on the live site?' ), default: false } );
}

export async function commandHandler( argv: CommandArgs< typeof builder > ) {
	const stopListeningForCancel = exitOnCancel();
	try {
		const remoteSite = await runCommand( argv.path, argv.options, argv.remoteSite, defaultLogger, {
			includeOnly: argv.includeOnly,
			overwriteLiveChanges: argv.overwriteLiveChanges,
			confirmOverwriteLiveChanges: process.stdin.isTTY ? confirmInTerminal : undefined,
			dryRun: argv.dryRun,
			review: reviewInTerminal,
		} );
		defaultLogger.reportResult( remoteSite && syncedSite( remoteSite ) );
	} catch ( error ) {
		if ( error instanceof LoggerError && error.code === LIVE_CHANGED_CODE ) {
			defaultLogger.reportError(
				new LoggerError(
					`${ error.message } ${ __(
						'To publish anyway, run the command again with --overwrite-live-changes.'
					) }`,
					undefined,
					error.code
				)
			);
		} else if ( error instanceof LoggerError ) {
			defaultLogger.reportError( error );
		} else {
			const loggerError = new LoggerError( __( 'Push failed' ), error );
			defaultLogger.reportError( loggerError );
		}
	} finally {
		stopListeningForCancel();
	}
}
