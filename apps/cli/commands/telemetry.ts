import { isAnalyticsOptedOut } from '@studio/common/lib/install';
import { writeUserPreferences } from '@studio/common/lib/user-settings/user-preferences';
import { __ } from '@wordpress/i18n';
import { STUDIO_SITES_ROOT } from 'cli/lib/site-paths';
import { recordTracksEvent } from 'cli/lib/tracks';
import { Logger } from 'cli/logger';
import type { TelemetryAction } from 'cli/commands/telemetry.command';

/**
 * The terminal's way to the usage statistics setting the apps have in Settings. The "on" message
 * says usage data is linked to the account, so turning it back on counts as seeing the usage
 * notice, as it does in the apps.
 */
export async function runCommand( action: TelemetryAction ): Promise< void > {
	const logger = new Logger< string >();

	if ( action !== 'status' ) {
		await writeUserPreferences(
			{ analyticsEnabled: action === 'on', surface: 'settings' },
			{ sitesRoot: STUDIO_SITES_ROOT, recordTracksEvent }
		);
	}

	if ( await isAnalyticsOptedOut() ) {
		logger.reportSuccess( __( 'Usage data sharing is off.' ) );
		return;
	}
	logger.reportSuccess(
		__(
			"Usage data sharing is on. When you're logged in to WordPress.com, new usage data is linked to your account."
		)
	);
}
