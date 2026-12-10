import { __, sprintf } from '@wordpress/i18n';
import { postSetAdminCredentials, shouldSetAdminCredentials } from 'cli/lib/admin-credentials';
import { getSiteUrl, updateSiteLatestCliPid } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon, isProcessRunning } from 'cli/lib/daemon-client';
import { markSiteRestarting } from 'cli/lib/site-operations';
import {
	getProcessName,
	startWordPressServer,
	stopWordPressServer,
} from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

/**
 * Serves the pulled site. `restart` reloads a server still running the blank
 * install's runtime; otherwise a running server keeps serving, since PHP
 * reads the pulled files on every request.
 */
export async function startPulledSite(
	site: ConfigSite,
	logger: Logger< string >,
	{ restart }: { restart: boolean }
): Promise< void > {
	try {
		await connectToDaemon();

		const runningProcess = await isProcessRunning( getProcessName( site.id ) );

		if ( restart ) {
			if ( runningProcess ) {
				await markSiteRestarting( site.id );
				await stopWordPressServer( site.id );
			}
			await startWordPressServer( site, logger, 'pull' );
			logger.reportSuccess( __( 'WordPress server restarted' ) );
			return;
		}

		// The pulled database replaced the local admin user, which a start would
		// recreate. An unreachable server is started instead.
		const credentialsResult = runningProcess
			? await reapplyAdminCredentials( site )
			: 'unreachable';
		if ( runningProcess && credentialsResult !== 'unreachable' ) {
			logger.reportSuccess( __( 'WordPress server already running' ) );
			// As `studio site start` does for a running site.
			if ( runningProcess.status === 'online' ) {
				await updateSiteLatestCliPid( site.id, runningProcess.pid );
			}
		} else {
			await startWordPressServer( site, logger, 'pull' );
			logger.reportSuccess( __( 'WordPress server started' ) );
		}
	} catch ( serverError ) {
		throw new LoggerError(
			__( 'Failed to start the WordPress server for the pulled site.' ),
			serverError
		);
	} finally {
		await disconnectFromDaemon();
	}
}

/**
 * Recreates the local admin user on a running site, which auto-login needs
 * after the pulled database replaced it. Returns 'skipped' when the site has
 * no stored credentials, and 'unreachable' when the server doesn't answer.
 */
async function reapplyAdminCredentials(
	site: ConfigSite
): Promise< 'applied' | 'skipped' | 'unreachable' > {
	const credentials = {
		adminUsername: site.adminUsername,
		adminPassword: site.adminPassword,
		adminEmail: site.adminEmail,
	};
	if ( ! shouldSetAdminCredentials( credentials ) ) {
		return 'skipped';
	}

	let response: Response;
	try {
		response = await postSetAdminCredentials(
			getSiteUrl( site ),
			credentials,
			AbortSignal.timeout( 15_000 )
		);
	} catch {
		return 'unreachable';
	}

	if ( ! response.ok ) {
		throw new LoggerError(
			sprintf(
				// translators: %d: HTTP status code.
				__( 'Failed to re-apply the admin credentials after the database refresh (HTTP %d).' ),
				response.status
			)
		);
	}

	return 'applied';
}
