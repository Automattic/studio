import path from 'path';
import { __ } from '@wordpress/i18n';
import { ArgumentsCamelCase } from 'yargs';
import yargsParser from 'yargs-parser';
import { getSiteContainingFolder } from 'cli/lib/cli-config/sites';
import { LoggerError } from 'cli/lib/logger-error';
import { getPhpChildEnv } from 'cli/lib/native-php/php-process';
import {
	prepareWpCliCommand,
	runWpCliCommand,
	type WpCliProcess,
} from 'cli/lib/run-wp-cli-command';
import { untildify, validatePhpVersion } from 'cli/lib/utils';
import { runWarmWpCliArgv, type WarmOutput } from 'cli/lib/warm-wp-cli';
import { getUnsupportedWpCliOptionMessage } from 'cli/lib/wp-cli-options';
import { GlobalOptions } from 'cli/types';
import type { ConfigSite } from '@studio/common/lib/config/schema';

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

/**
 * What `studio wp` runs for the arguments after `wp`, given in folder `cwd`
 * with environment `env`: the site's WP-CLI process, for the site at `--path`
 * or containing `cwd`, or a LoggerError saying why it does not run.
 */
export async function resolveWpCliProcess(
	cwd: string,
	argv: string[],
	env: NodeJS.ProcessEnv,
	findSite: ( folder: string ) => Promise< ConfigSite > = getSiteContainingFolder
): Promise< WpCliProcess & { env: NodeJS.ProcessEnv } > {
	const { site, args, phpVersion } = await resolveWpCliRun( cwd, argv, findSite );
	const command = await prepareWpCliCommand( site, args, { phpVersion } );
	return { ...command, env: getPhpChildEnv( undefined, env ) };
}

/**
 * `studio wp` for the arguments after `wp`, given in folder `cwd` with
 * environment `env` and no input, run on a WordPress loaded once for the site (runWarmWpCliArgv());
 * undefined for a command a WP-CLI process runs, or that does not run.
 */
export async function runLoadedWpCli(
	cwd: string,
	argv: string[],
	env: NodeJS.ProcessEnv,
	findSite: ( folder: string ) => Promise< ConfigSite > = getSiteContainingFolder
): Promise< WarmOutput | undefined > {
	const run = await resolveWpCliRun( cwd, argv, findSite ).catch( () => undefined );
	return (
		run &&
		runWarmWpCliArgv( run.site, run.args, {
			phpVersion: run.phpVersion,
			env: getPhpChildEnv( undefined, env ),
		} )
	);
}

async function resolveWpCliRun(
	cwd: string,
	argv: string[],
	findSite: ( folder: string ) => Promise< ConfigSite >
) {
	const { args, phpVersion } = parseWpCliArgv( argv );
	// `studio wp`'s site is its global --path (-p) option, as yargs reads it.
	const { path: sitePath } = yargsParser( argv, {
		string: [ 'path' ],
		alias: { path: [ 'p' ] },
	} );
	const site = await findSite(
		sitePath ? path.resolve( cwd, untildify( String( sitePath ) ) ) : cwd
	);
	return { site, args, phpVersion: validatePhpVersion( phpVersion ?? site.phpVersion ) };
}

function parseWpCliArgv( argv: string[] ): { args: string[]; phpVersion?: string } {
	let wpCliArgv = removeArgumentFromArgv( argv, 'path' );
	const parsedWpCliArgs = yargsParser( wpCliArgv );

	if ( parsedWpCliArgs._[ 0 ] === 'shell' ) {
		throw new LoggerError(
			__(
				'Studio CLI does not support the WP-CLI `shell` command. Consider adding your code to a file and using the `eval` command.'
			)
		);
	}

	const unsupportedOptionMessage = getUnsupportedWpCliOptionMessage( wpCliArgv );
	if ( unsupportedOptionMessage ) {
		throw new LoggerError( unsupportedOptionMessage );
	}

	const phpVersion =
		parsedWpCliArgs[ 'php-version' ] !== undefined
			? String( parsedWpCliArgs[ 'php-version' ] )
			: undefined;
	wpCliArgv = removeArgumentFromArgv( wpCliArgv, 'php-version' );
	wpCliArgv = removeArgumentFromArgv( wpCliArgv, 'avoid-telemetry', false );
	return { args: wpCliArgv, phpVersion };
}

export async function commandHandler( argv: ArgumentsCamelCase< GlobalOptions > ) {
	try {
		const { args, phpVersion } = parseWpCliArgv( process.argv.slice( 3 ) );
		await runCommand( argv.path, args, { phpVersion } );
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
