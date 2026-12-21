import { openLiveSite } from '@studio/common/sites/remote-sites';
import { previewSignInUrl } from '@studio/common/sites/live-preview';
import { parseRemoteSite } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __ } from '@wordpress/i18n';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< string >();

/**
 * The address that signs an app's preview in to a live site, for the app at `origin`, or for the
 * site itself without one. Resolves null when the site's server can't be reached to sign in.
 */
export async function runCommand( remoteSite: string, origin?: string ): Promise< string | null > {
	const { provider, identifier } = parseRemoteSite( remoteSite );
	if ( ! identifier ) {
		return null;
	}
	const live = await openLiveSite( getProviderServices( provider ), identifier );
	if ( ! live ) {
		return null;
	}
	try {
		return await previewSignInUrl( live, origin );
	} finally {
		await live.close();
	}
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'sign-in-preview <remote-site>',
		// What the apps run when a live site's preview opens: not for people.
		describe: false,
		builder: ( signInYargs ) =>
			signInYargs
				.positional( 'remote-site', {
					type: 'string',
					demandOption: true,
					describe: __( 'The site, as <provider>:<site ID or URL>' ),
				} )
				.option( 'origin', {
					type: 'string',
					describe: __( 'The app that frames the site' ),
				} ),
		handler: async ( argv ) => {
			try {
				const url = await runCommand( String( argv.remoteSite ), argv.origin );
				logger.reportResult( { url } );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to sign in to the site' ), error )
				);
			}
		},
	} );
};
