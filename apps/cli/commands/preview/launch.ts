import { normalizeHostname } from '@studio/common/lib/normalize-hostname';
import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { __, sprintf } from '@wordpress/i18n';
import { openBrowser } from 'cli/lib/browser';
import { wpcomPreviews } from 'cli/lib/preview-sites';
import { getSnapshotsFromConfig } from 'cli/lib/snapshots';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { Snapshot } from '@studio/common/types/snapshot';

/**
 * Where the owner buys a preview site, which makes it their live site: the link WordPress.com gives
 * for it. A preview that was bought, ended or deleted has none, and neither does a preview of changes
 * to a live site, which is published there instead.
 */
export async function getPreviewLaunch(
	host: string
): Promise< { snapshot: Snapshot; launchUrl: string } > {
	const token = await requireAuthToken();
	const snapshot = ( await getSnapshotsFromConfig( token.id ) ).find(
		( item ) => normalizeHostname( item.url ) === host
	);
	if ( ! snapshot ) {
		throw new LoggerError( __( 'Preview site not found' ), undefined, 'not_found' );
	}
	const launchUrl = ( await wpcomPreviews.list( { token: token.accessToken } ) ).find(
		( preview ) => preview.id === snapshot.atomicSiteId
	)?.launchUrl;
	if ( ! launchUrl ) {
		throw new LoggerError(
			__(
				'This preview site can’t be made live: it was bought, ended or deleted, or it shows changes to a live site.'
			),
			undefined,
			'not_launchable'
		);
	}
	return { snapshot, launchUrl };
}

export async function runCommand(
	host: string,
	logger: Logger< string > = new Logger< string >()
): Promise< string > {
	const { snapshot, launchUrl } = await getPreviewLaunch( host );
	logger.reportSuccess(
		/* translators: %s: link to WordPress.com's checkout for the preview site */
		sprintf( __( 'Choose a plan to make it live: %s' ), launchUrl )
	);
	logger.reportResult( { launchUrl } );
	await recordPreviewCheckoutEvent( snapshot );
	await openBrowser( launchUrl ).catch( () => undefined );
	return launchUrl;
}

// The same event as the app's Launch and Continue buttons, which open this checkout too.
async function recordPreviewCheckoutEvent( snapshot: Snapshot ): Promise< void > {
	try {
		await recordTracksEvent( TRACKS_EVENTS.SYNC_PUBLISH_SITE, {
			entry_point: 'preview_launch',
			// A preview with a launch link is on WordPress.com.
			blog_id: snapshot.atomicSiteId,
			...( await getSiteTracksProps( { siteId: snapshot.localSiteId }, snapshot ) ),
		} );
	} catch {
		// Best-effort telemetry — never block or fail the launch.
	}
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'launch <host>',
		describe: __( 'Make a preview site your live site' ),
		builder: ( yargs ) =>
			yargs
				.positional( 'host', {
					type: 'string',
					description: __( 'Hostname of the preview site' ),
					demandOption: true,
				} )
				.option( 'path', { hidden: true } ),
		handler: async ( argv ) => {
			const logger = new Logger< string >();
			try {
				await runCommand( normalizeHostname( argv.host ), logger );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to find the preview site’s launch link' ), error )
				);
			}
		},
	} );
};
