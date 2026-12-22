import { __ } from '@wordpress/i18n';
import { disconnectFromDaemon } from 'cli/lib/daemon-client';
import {
	ensureOrganizationHome,
	listOrganizationBots,
	runOrganizationWpCli,
} from 'cli/lib/organization-home';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< string >();

/**
 * Sets up the organization's hidden WordPress and lists its bots, or runs WP-CLI in it when given
 * arguments, which is how a bot is added for now.
 */
export async function runCommand( wpCliArgs: string[] ): Promise< void > {
	await ensureOrganizationHome( logger );
	if ( wpCliArgs.length ) {
		process.exitCode = await runOrganizationWpCli( wpCliArgs );
	}
	const bots = await listOrganizationBots();
	if ( ! wpCliArgs.length ) {
		logger.reportResult( bots );
	}
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'organization [wp-cli-args..]',
		// What the apps run to list the bots: not for people.
		describe: false,
		builder: ( organizationYargs ) =>
			organizationYargs
				.parserConfiguration( { 'unknown-options-as-args': true } )
				.positional( 'wp-cli-args', { type: 'string', array: true } )
				.option( 'path', { hidden: true } )
				// WP-CLI prints its own.
				.help( false )
				.version( false ),
		handler: async () => {
			try {
				// As typed: yargs would read the options as Studio's. The apps add their own to every command.
				const typed = process.argv.slice( process.argv.indexOf( 'organization' ) + 1 );
				await runCommand( typed.filter( ( arg ) => arg !== '--avoid-telemetry' ) );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to list the organization’s bots' ), error )
				);
			} finally {
				await disconnectFromDaemon();
			}
		},
	} );
};
