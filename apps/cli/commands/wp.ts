import { Readable } from 'node:stream';
import type { Socket } from 'node:net';
import { openLiveSite } from '@studio/common/sites/remote-sites';
import { parseRemoteSite } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __, sprintf } from '@wordpress/i18n';
import { ArgumentsCamelCase } from 'yargs';
import yargsParser from 'yargs-parser';
import { getSiteContainingFolder } from 'cli/lib/cli-config/sites';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { validatePhpVersion } from 'cli/lib/utils';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { LoggerError } from 'cli/lib/logger-error';
import { GlobalOptions } from 'cli/types';

export async function runCommand(
	siteFolder: string,
	args: string[],
	options: { phpVersion?: string } = {}
): Promise< void > {
	const site = await getSiteContainingFolder( siteFolder );
	const phpVersion = validatePhpVersion( options.phpVersion ?? site.phpVersion );

	// Connect the PHP child directly to the terminal for piped/interactive stdin, live
	// streaming output and colors. `reapPhpTreeOnInterrupt` handles Ctrl+C.
	await using command = await runWpCliCommand( site, args, { phpVersion, stdio: 'inherit' } );
	process.exitCode = await command.exitCode;
}

// Runs WP-CLI on the site's server, as the agent does in a live chat.
export async function runRemoteCommand( remoteSite: string, args: string[] ): Promise< void > {
	const { provider, identifier } = parseRemoteSite( remoteSite );
	if ( ! identifier ) {
		throw new LoggerError(
			sprintf( __( 'Name the site with `--remote-site %s:<site>`, its ID or URL.' ), provider )
		);
	}
	if ( provider === 'wpcom' ) {
		await requireAuthToken();
	}
	const live = await openLiveSite( getProviderServices( provider ), identifier );
	if ( ! live ) {
		throw new LoggerError(
			sprintf(
				// translators: %s: a site's ID or URL
				__(
					'Studio can’t reach %s over SSH. A WordPress.com site needs a plan with hosting features, activated in its settings.'
				),
				identifier
			)
		);
	}
	const stdin = process.stdin.isTTY ? undefined : process.stdin;
	// Output a closed pipe, as `| head` leaves, no longer takes is dropped.
	process.stdout.on( 'error', () => undefined );
	try {
		const { exitCode, stderr } = await live.wpCli( args, {
			stdin: stdin && ( Readable.toWeb( stdin ) as ReadableStream< Uint8Array > ),
			stdout: new WritableStream( {
				write: ( chunk ) =>
					new Promise( ( resolve ) => void process.stdout.write( chunk, () => resolve() ) ),
			} ),
		} );
		process.stderr.write( stderr );
		process.exitCode = exitCode;
	} finally {
		// Input the command didn't read stays open, and would keep the CLI running.
		( stdin as Partial< Socket > | undefined )?.unref?.();
		await live.close();
	}
}

function removeArgumentFromArgv(
	argv: string[],
	argName: string,
	hasValue: boolean = true
): string[] {
	argv = argv.slice( 0 );

	while ( argv.indexOf( `--${ argName }` ) !== -1 ) {
		const argIndex = argv.indexOf( `--${ argName }` );
		// Remove 2 elements for --arg value, or 1 element for boolean flags like --no-path
		argv.splice( argIndex, hasValue ? 2 : 1 );
	}

	while ( argv.find( ( arg ) => arg.startsWith( `--${ argName }=` ) ) ) {
		const argIndex = argv.findIndex( ( arg ) => arg.startsWith( `--${ argName }=` ) );
		argv.splice( argIndex, 1 );
	}

	return argv;
}

export async function commandHandler( argv: ArgumentsCamelCase< GlobalOptions > ) {
	try {
		let wpCliArgv = removeArgumentFromArgv( process.argv.slice( 3 ), 'path' );
		const parsedWpCliArgs = yargsParser( wpCliArgv );

		if ( parsedWpCliArgs._[ 0 ] === 'shell' ) {
			throw new LoggerError(
				__(
					'Studio CLI does not support the WP-CLI `shell` command. Consider adding your code to a file and using the `eval` command.'
				)
			);
		}

		const phpVersion =
			parsedWpCliArgs[ 'php-version' ] !== undefined
				? String( parsedWpCliArgs[ 'php-version' ] )
				: undefined;
		wpCliArgv = removeArgumentFromArgv( wpCliArgv, 'php-version' );
		wpCliArgv = removeArgumentFromArgv( wpCliArgv, 'avoid-telemetry', false );

		const remoteSite = parsedWpCliArgs[ 'remote-site' ];
		if ( remoteSite !== undefined ) {
			await runRemoteCommand(
				String( remoteSite === true ? '' : remoteSite ),
				removeArgumentFromArgv( wpCliArgv, 'remote-site' )
			);
			return;
		}
		await runCommand( argv.path, wpCliArgv, { phpVersion } );
	} catch ( error ) {
		const { Logger } = await import( 'cli/logger' );
		const logger = new Logger< '' >();
		if ( error instanceof LoggerError ) {
			logger.reportError( error );
		} else {
			const loggerError = new LoggerError( __( 'Failed to run WP-CLI command' ), error );
			logger.reportError( loggerError );
		}
	}
}
