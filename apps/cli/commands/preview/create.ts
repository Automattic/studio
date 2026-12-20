import fs from 'fs';
import os from 'os';
import path from 'path';
import { SNAPSHOT_EVENTS } from '@studio/common/lib/cli-events';
import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { getEditedDefaultThemesWarning } from '@studio/common/lib/snapshots';
import { PreviewCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { type Snapshot } from '@studio/common/types/snapshot';
import { type SyncSite } from '@studio/common/types/sync';
import { __, sprintf } from '@wordpress/i18n';
import { archiveSiteContent, cleanup } from 'cli/lib/archive';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { countSitePreviews, getNextSnapshotSequence } from 'cli/lib/cli-config/snapshots';
import { emitCliEvent } from 'cli/lib/daemon-client';
import { findEditedDefaultThemes } from 'cli/lib/edited-default-themes';
import { getPreviewLinks, prepareStudioPlugin } from 'cli/lib/studio-plugin';
import { buildPreviewSite, getLivePreviewSite } from 'cli/lib/preview-sites';
import { exportBlueprint } from 'cli/lib/blueprint-export';
import { withSiteOperation } from 'cli/lib/site-operations';
import { getSiteVersion } from 'cli/lib/site-versions';
import { getSnapshotsFromConfig, saveSnapshotToConfig } from 'cli/lib/snapshots';
import { exitOnCancel, onCancel, reportSyncActivity } from 'cli/lib/sync-activity';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { classifyPreviewFailure } from 'cli/lib/utils';
import { validateSiteSize } from 'cli/lib/validation';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { PreviewSite } from '@studio/providers';

export type ReportPreviewStep = ( action: LoggerAction, message: string, progress: number ) => void;

/**
 * Warns when the site's active default theme has edited files, which a WordPress.com preview
 * doesn't show. Returns the warning, for the preview's success activity. Never fails the preview.
 */
export async function warnAboutEditedDefaultThemes(
	siteFolder: string,
	logger: Logger< LoggerAction >
): Promise< string | undefined > {
	try {
		const themes = await findEditedDefaultThemes( siteFolder );
		if ( themes.length === 0 ) {
			return undefined;
		}
		const warning = getEditedDefaultThemesWarning( themes );
		logger.reportWarning( warning );
		return warning;
	} catch {
		return undefined;
	}
}

/**
 * Tells the owner where to buy the preview, which makes it their live site. A preview of changes to
 * a live site has no such link.
 */
export function reportLaunchUrl( launchUrl: string | undefined, logger: Logger< LoggerAction > ) {
	if ( launchUrl ) {
		logger.reportSuccess(
			/* translators: %s: link to WordPress.com's checkout for the preview site */
			sprintf( __( 'Make it your live site: %s' ), launchUrl )
		);
	}
}

// WordPress Remix's limit for a copy, which it downloads from the preview when the team approves it.
const MAX_COPY_BYTES = 50 * 1024 * 1024;

// The copy of the whole site visitors can download, carried by the preview when the user lets them. One
// that fails to build, or is too large, is left out and the preview is still built.
async function buildPreviewCopy(
	siteFolder: string,
	logger: Logger< LoggerAction >
): Promise< ( { path: string } & AsyncDisposable ) | null > {
	const bundlePath = path.join(
		os.tmpdir(),
		`studio-preview-copy-${ process.pid }-${ Date.now() }.zip`
	);
	const dispose = () => fs.promises.rm( bundlePath, { force: true } );
	try {
		await exportBlueprint( await getSiteByFolder( siteFolder ), bundlePath );
		if ( ( await fs.promises.stat( bundlePath ) ).size > MAX_COPY_BYTES ) {
			throw new Error( __( 'it is larger than 50 MB' ) );
		}
		return { path: bundlePath, [ Symbol.asyncDispose ]: dispose };
	} catch ( error ) {
		await dispose();
		logger.reportWarning(
			sprintf(
				/* translators: %s: error message */
				__( 'Could not add a copy of the site to this preview: %s' ),
				error instanceof Error ? error.message : String( error )
			)
		);
		return null;
	}
}

/**
 * Builds a preview from a local site: validate, archive, then push it to a new preview (`name`) or
 * to an existing one (`siteId`). Shared by `preview create` and `preview update`.
 */
export async function buildWpcomPreview( {
	siteId,
	siteFolder,
	archivePath,
	target,
	accessToken,
	logger,
	reportStep,
	onArchiveBytes,
	liveSiteSelection,
	existingPreview,
	allowCopy,
	signal,
}: {
	siteId: string;
	siteFolder: string;
	archivePath: string;
	target: { name: string } | { siteId: number };
	accessToken: string;
	logger: Logger< LoggerAction >;
	reportStep: ReportPreviewStep;
	onArchiveBytes?: ( bytes: number | undefined ) => void;
	liveSiteSelection?: string;
	existingPreview?: import('@studio/common/types/snapshot').Snapshot;
	allowCopy: boolean;
	signal?: AbortSignal;
} ): Promise< {
	preview: PreviewSite;
	versionId: string;
	liveSite: SyncSite | undefined;
	warning: string | undefined;
} > {
	const liveSite = await getLivePreviewSite( siteId, liveSiteSelection, existingPreview );
	await validateSiteSize( siteFolder, { onWpcom: true } );
	const warning = await warnAboutEditedDefaultThemes( siteFolder, logger );

	reportStep( LoggerAction.ARCHIVE, __( 'Creating archive…' ), 5 );
	await using copy = allowCopy ? await buildPreviewCopy( siteFolder, logger ) : null;
	const links = await getPreviewLinks( accessToken );
	// The version is taken under the same lock as the archive, so it's what the preview holds.
	const versionId = await withSiteOperation( siteFolder, 'export', async () => {
		const version = await getSiteVersion( siteId, siteFolder );
		await using plugin = await prepareStudioPlugin( siteFolder, links, copy?.path );
		await archiveSiteContent( siteFolder, archivePath, {
			onWpcom: true,
			extraFiles: plugin.files,
		} );
		return version;
	} );
	const archiveBytes = fs.statSync( archivePath, { throwIfNoEntry: false } )?.size;
	onArchiveBytes?.( archiveBytes );
	logger.reportSuccess( __( 'Archive created' ) );

	reportStep( LoggerAction.UPLOAD, __( 'Uploading archive…' ), 30 );
	let uploaded = false;
	const preview = await buildPreviewSite(
		accessToken,
		archivePath,
		target,
		{ originId: siteId, liveSiteId: liveSite?.id },
		( { phase } ) => {
			if ( phase === 'uploading' || uploaded ) {
				return;
			}
			uploaded = true;
			logger.reportSuccess( __( 'Archive uploaded' ) );
			reportStep(
				LoggerAction.READY,
				'name' in target ? __( 'Creating preview site…' ) : __( 'Updating preview site…' ),
				60
			);
		},
		signal
	);
	return { preview, versionId, liveSite, warning };
}

export async function runCommand(
	siteFolder: string,
	name?: string,
	logger: Logger< LoggerAction > = new Logger< LoggerAction >(),
	liveSiteSelection?: string,
	allowCopy = false,
	signal?: AbortSignal
): Promise< Snapshot > {
	const archivePath = path.join(
		os.tmpdir(),
		`${ path.basename( siteFolder ) }-${ Date.now() }.zip`
	);
	const forgetArchive = onCancel( () => cleanup( archivePath ) );
	const startedAt = Date.now();
	let siteId: string | undefined;
	let snapshot: Snapshot | undefined;
	let step: LoggerAction | undefined;
	let archiveBytes: number | undefined;
	let blogId: number | undefined;

	try {
		const site = await getSiteByFolder( siteFolder );
		siteId = site.id;
		const reportStep = ( action: LoggerAction, message: string, progress: number ) => {
			step = action;
			logger.reportStart( action, message );
			void reportSyncActivity( site.id, {
				kind: 'pending',
				direction: 'preview',
				message,
				progress,
				action,
			} );
		};
		const token = await requireAuthToken();
		signal?.throwIfAborted();
		reportStep( LoggerAction.VALIDATE, __( 'Validating…' ), 0 );

		let snapshotName = name;
		if ( ! snapshotName ) {
			const snapshots = await getSnapshotsFromConfig( token.id );
			const sequence = getNextSnapshotSequence( site.id, snapshots, token.id );
			snapshotName = sprintf(
				/* translators: 1: Site name 2: Sequence number (e.g. "My Site Name Preview 1") */
				__( '%1$s Preview %2$d' ),
				site.name,
				sequence
			);
		}

		const { preview, versionId, liveSite, warning } = await buildWpcomPreview( {
			siteId: site.id,
			liveSiteSelection,
			allowCopy,
			siteFolder,
			archivePath,
			target: { name: snapshotName },
			accessToken: token.accessToken,
			logger,
			reportStep,
			onArchiveBytes: ( bytes ) => ( archiveBytes = bytes ),
			signal,
		} );
		signal?.throwIfAborted();
		blogId = Number( preview.id );
		const link = preview.shareUrl ?? preview.url;
		logger.reportSuccess( sprintf( __( 'Preview site available at: %s' ), link ) );
		if ( liveSite && preview.liveSiteId === liveSite.id ) {
			logger.reportSuccess(
				sprintf(
					/* translators: %s: Name or URL of the connected WordPress.com site */
					__( 'Publish to %s to apply these changes.' ),
					liveSite.name || liveSite.url
				)
			);
		}
		reportLaunchUrl( preview.launchUrl, logger );

		reportStep( LoggerAction.APPDATA, __( 'Saving preview site to Studio…' ), 95 );
		snapshot = await saveSnapshotToConfig(
			siteFolder,
			preview,
			token.id,
			snapshotName,
			versionId,
			allowCopy
		);
		logger.reportSuccess( __( 'Preview site saved to Studio' ) );
		await emitCliEvent( { event: SNAPSHOT_EVENTS.CREATED, data: { snapshotUrl: snapshot.url } } );
		await recordPreviewCreateEvent( siteFolder, snapshot, {
			blog_id: blogId,
			success: true,
			time_ms: Date.now() - startedAt,
			archive_bytes: archiveBytes,
			site_preview_count: countSitePreviews(
				site.id,
				await getSnapshotsFromConfig( token.id ),
				token.id
			),
		} );
		await reportSyncActivity( siteId, { kind: 'success', direction: 'preview', warning } );

		logger.reportResult( { name: snapshot.name, url: snapshot.url } );
		return snapshot;
	} catch ( error ) {
		// exitOnCancel reports the outcome and exits after cleaning up the archive.
		if ( signal?.aborted ) throw error;
		if ( siteId ) {
			await reportSyncActivity( siteId, {
				kind: 'error',
				direction: 'preview',
				message: error instanceof Error ? error.message : String( error ),
			} );
		}
		await recordPreviewCreateEvent( siteFolder, snapshot, {
			blog_id: blogId,
			success: false,
			failure_reason: classifyPreviewFailure( error, step ),
			time_ms: Date.now() - startedAt,
			archive_bytes: archiveBytes,
		} );
		throw error instanceof LoggerError
			? error
			: new LoggerError( __( 'Failed to create preview site' ), error );
	} finally {
		forgetArchive();
		void cleanup( archivePath );
	}
}

async function recordPreviewCreateEvent(
	siteFolder: string,
	snapshot: Snapshot | undefined,
	props: {
		// The preview's WordPress.com site, once it was built.
		blog_id: number | undefined;
		success: boolean;
		failure_reason?: string;
		time_ms: number;
		archive_bytes?: number;
		site_preview_count?: number;
	}
): Promise< void > {
	try {
		await recordTracksEvent( TRACKS_EVENTS.PREVIEW_SITE_CREATE, {
			...props,
			...( await getSiteTracksProps( { siteFolder: siteFolder }, snapshot ) ),
		} );
	} catch {
		// Best-effort telemetry — never block or fail preview creation.
	}
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'create',
		describe: __( 'Create a preview site' ),
		builder: ( yargs ) => {
			return yargs
				.option( 'live-site', {
					type: 'string',
					description: __( 'Connected live site ID, or none' ),
				} )
				.option( 'name', {
					type: 'string',
					description: __( 'Preview site name' ),
				} )
				.option( 'allow-copy', {
					type: 'boolean',
					default: false,
					description: __(
						'Let anyone with the link download a copy of the whole site, users and their emails included'
					),
				} );
		},
		handler: async ( argv ) => {
			const logger = new Logger< LoggerAction >();
			const abort = new AbortController();
			const stopListeningForCancel = exitOnCancel( abort );
			try {
				await runCommand(
					argv.path,
					argv.name,
					logger,
					argv.liveSite,
					argv.allowCopy,
					abort.signal
				);
			} catch ( error ) {
				if ( ! abort.signal.aborted ) logger.reportError( error as LoggerError );
			} finally {
				stopListeningForCancel();
			}
		},
	} );
};
