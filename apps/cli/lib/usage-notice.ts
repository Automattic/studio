import chalk from '@studio/common/lib/chalk';
import { readConfig } from '@studio/common/lib/config/store';
import { getLocalizedLink } from '@studio/common/lib/docs-links';
import { writeUsageNoticeSeen } from '@studio/common/lib/user-settings/onboarding';
import { __, sprintf } from '@wordpress/i18n';
import { renderBannerBox } from 'cli/lib/banner-box';
import { isTuiCommandRun } from 'cli/lib/tos-notice';

/**
 * The CLI's version of the app's "Usage data and your account" notice. Shared by the stderr
 * banner, the login prompt and the Studio Code UI.
 */
export function formatUsageNoticeLines(): string[] {
	return [
		__( "When you're logged in to WordPress.com, new usage data is linked to your account." ),
		'',
		__( 'Turn it off at any time with `studio telemetry off`.' ),
		sprintf(
			/* translators: %s: URL of the telemetry documentation */
			__( 'Learn more: %s' ),
			chalk.cyan( getLocalizedLink( undefined, 'docsTelemetry' ) )
		),
	];
}

/**
 * Shows the usage notice once and records that it was seen, which is what lets logged-in events be
 * linked to the WordPress.com account (`identifyTracksEvent`). It only counts when someone can read
 * it: not when a Studio app runs the CLI (the app shows its own notice), and not without a terminal
 * (agents, scripts, `studio mcp`), where it waits for the next visible run. Skipped for people who
 * turned usage statistics off, since nothing is linked for them, and for people who are logged
 * out, unless `beforeLogin` says they are about to log in.
 */
export async function maybeShowUsageNotice(
	render: () => void,
	{ beforeLogin = false }: { beforeLogin?: boolean } = {}
): Promise< void > {
	if ( Boolean( process.send ) || ! process.stderr.isTTY ) {
		return;
	}
	try {
		const { preferences, providers } = await readConfig();
		if ( preferences.usageNoticeSeen === true || preferences.analyticsOptOut === true ) {
			return;
		}
		if ( ! beforeLogin ) {
			if ( ! providers.configs.wpcom ) {
				return;
			}
			// Loaded only here: it brings in the provider registry, which CLI startup keeps out.
			const { getCurrentUserId } = await import( '@studio/common/lib/auth-token' );
			if ( ! ( await getCurrentUserId() ) ) {
				return;
			}
		}
		render();
		await writeUsageNoticeSeen();
	} catch {
		// The notice must never break the command. Unrecorded, it shows again next run.
	}
}

export function writeUsageNoticeBanner(): void {
	const lines = formatUsageNoticeLines().map( ( line, index ) =>
		index === 0 ? line : chalk.dim( line )
	);
	process.stderr.write( renderBannerBox( [ '', ...lines, '' ], chalk.blue ) );
}

/**
 * Prints the usage notice to stderr before a command runs, for people who are already logged in.
 * The Studio Code UI renders it natively, as it does the Terms of Service notice.
 */
export async function setupUsageNotice(): Promise< void > {
	if ( isTuiCommandRun() ) {
		return;
	}
	await maybeShowUsageNotice( writeUsageNoticeBanner );
}
