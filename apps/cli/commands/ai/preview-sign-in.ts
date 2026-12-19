import { mintLivePreviewSignIn } from '@studio/common/sites/live-preview-sign-in';
import { openLiveSite } from '@studio/common/sites/remote-sites';
import { parseRemoteSite } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __ } from '@wordpress/i18n';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< string >();

/**
 * Session cookies that sign Studio's preview in to a live site. Resolves null when the site
 * can't be reached over SSH.
 */
export async function runCommand( remoteSite: string ) {
	const { provider, identifier } = parseRemoteSite( remoteSite );
	if ( ! identifier ) {
		return null;
	}
	const live = await openLiveSite( getProviderServices( provider ), identifier );
	if ( ! live ) {
		return null;
	}
	try {
		return await mintLivePreviewSignIn( live );
	} finally {
		await live.close();
	}
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'preview-sign-in <remote-site>',
		// What the apps run when a live site's preview opens: not for people.
		describe: false,
		builder: ( signInYargs ) =>
			signInYargs.positional( 'remote-site', {
				type: 'string',
				demandOption: true,
				describe: __( 'The site, as <provider>:<site ID or URL>' ),
			} ),
		handler: async ( argv ) => {
			try {
				logger.reportResult( await runCommand( String( argv.remoteSite ) ) );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to sign in to the site preview' ), error )
				);
			}
		},
	} );
};
