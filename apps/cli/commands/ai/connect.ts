import { CONNECTING_PROGRESS } from '@studio/common/sites/live-connection';
import { openLiveSite } from '@studio/common/sites/remote-sites';
import { parseRemoteSite } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __ } from '@wordpress/i18n';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< string >();

/**
 * Opens a live site's connection and leaves it open, so the next turn of a chat on the site starts
 * without signing in. Resolves with whether the site can be reached that way.
 */
export async function runCommand(
	remoteSite: string,
	onConnecting?: () => void
): Promise< boolean > {
	const { provider, identifier } = parseRemoteSite( remoteSite );
	if ( ! identifier ) {
		return false;
	}
	if ( provider === 'wpcom' ) {
		await requireAuthToken();
	}
	const live = await openLiveSite( getProviderServices( provider ), identifier, { onConnecting } );
	await live?.close();
	return Boolean( live );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'connect <remote-site>',
		// What the apps run when a chat on a live site opens: not for people.
		describe: false,
		builder: ( connectYargs ) =>
			connectYargs.positional( 'remote-site', {
				type: 'string',
				demandOption: true,
				describe: __( 'The site, as <provider>:<site ID or URL>' ),
			} ),
		handler: async ( argv ) => {
			try {
				const connected = await runCommand( String( argv.remoteSite ), () =>
					logger.reportProgress( CONNECTING_PROGRESS )
				);
				logger.reportResult( { connected } );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to connect to the site' ), error )
				);
			}
		},
	} );
};
