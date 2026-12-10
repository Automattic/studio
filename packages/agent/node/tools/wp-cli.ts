import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE } from './define-tool';
import { openSite } from '@studio/agent/node/site-access';
import { getUnsupportedWpCliPostContentMessage } from './wp-cli-post-content';
import type { LiveSiteAccess } from '@studio/providers';

import { splitCommandArgs } from '../wp-cli-args';

function getUnsupportedWpCliOptionMessage( args: string[] ): string | null {
	const unsupportedOption = args.find( ( arg ) => /^[‐-―]\S+/.test( arg ) );
	if ( ! unsupportedOption ) {
		return null;
	}
	return `Unsupported WP-CLI option "${ unsupportedOption }": use ASCII hyphens, for example "--porcelain", not a typographic dash.`;
}

const SHELL_SEPARATORS = new Set( [ '&&', '||', ';', '|' ] );

// The `db` commands that run a MySQL client (query, export, cli…) connect with
// wp-config.php's credentials, which a Studio site, stored in SQLite, leaves
// as placeholders: the client reports MySQL's access denied (error 1045).
function sqliteNote( output: string ): string {
	return /\b1045\b.*Access denied/.test( output )
		? '\nThis site stores its database in SQLite (wp-content/database/.ht.sqlite), with no MySQL server for a MySQL client to connect to. Read WordPress data with object commands such as `post list`, `option get` or `user list`, or with `eval` and WordPress functions.'
		: '';
}

interface WpCliOutput {
	exitCode: number;
	stdout: string;
	stderr: string;
}

// Runs the command as literal arguments, and reports its output, or throws it when it failed.
async function runCommand(
	command: string,
	run: ( args: string[] ) => Promise< WpCliOutput >
): Promise< string > {
	try {
		const wpCliArgs = splitCommandArgs( command );
		const unsupportedOptionMessage = getUnsupportedWpCliOptionMessage( wpCliArgs );
		if ( unsupportedOptionMessage ) {
			throw new Error( unsupportedOptionMessage );
		}
		if ( wpCliArgs.some( ( arg ) => SHELL_SEPARATORS.has( arg ) ) ) {
			throw new Error(
				'WP-CLI runs one command without a shell; run each command in its own call.'
			);
		}
		const unsupportedPostContentMessage = getUnsupportedWpCliPostContentMessage( wpCliArgs );
		if ( unsupportedPostContentMessage ) {
			throw new Error( unsupportedPostContentMessage );
		}

		const { exitCode, stdout, stderr } = await run( wpCliArgs );

		let output = '';
		if ( stdout ) {
			output += stdout;
		}
		if ( stderr ) {
			output += ( output ? '\n' : '' ) + `stderr: ${ stderr }`;
		}
		if ( exitCode !== 0 ) {
			output += `\nExit code: ${ exitCode }`;
			throw new Error( output + sqliteNote( output ) );
		}
		return output || 'Command completed with no output.';
	} catch ( error ) {
		throw new Error(
			`Failed to run WP-CLI command: ${ error instanceof Error ? error.message : String( error ) }`
		);
	}
}

const COMMAND_DESCRIPTION =
	'The WP-CLI command to run (without the "wp" prefix). Example: "plugin list --status=active"';

const LITERAL_ARGUMENTS =
	'The command takes literal arguments, not shell syntax — never use shell substitution or shell syntax such as `$(cat file)`, backticks, pipes, redirection, or environment variables to provide post content. ';

const LOCAL_DESCRIPTION =
	'Runs a WP-CLI command on a specific WordPress site. The site must be running (site_start if needed). ' +
	'Examples: "plugin install woocommerce --activate", "option get blogname", "user list". ' +
	LITERAL_ARGUMENTS +
	'For large post content, write the validated markup to a scratch file inside the site directory and pass its path to `post create <file>` (or `post update <id> <file>`) — this avoids the OS command-length limit. For smaller content you may instead pass it inline with `--post_content=...` as the final argument. ' +
	'Studio sites store their data in SQLite behind a MySQL emulation layer (the database file is `<site-path>/wp-content/database/.ht.sqlite`), so `db query` takes regular MySQL queries, and `db tables` and `db search` work too. Table names start with the site prefix that `db prefix` prints. `db export` writes a SQLite file, not a MySQL dump: use site_export to get a `.sql` file for a MySQL host. ' +
	'Users can browse the database themselves with phpMyAdmin from the site overview in the Studio app while the site is running, or with `sqlite3 <site-path>/wp-content/database/.ht.sqlite` (pre-installed on macOS).';

const liveDescription = ( drafts: string ) =>
	'Runs a WP-CLI command on the live site, on its server, with its plugins and theme loaded. ' +
	'Examples: "option get blogname", "post list --post_type=page", "plugin list". ' +
	LITERAL_ARGUMENTS +
	`For post content, write the markup with Write to a file in the drafts folder (${ drafts }) and pass its path to \`post create <file>\` (or \`post update <id> <file>\`). ` +
	'The site runs MySQL or MariaDB.';

// On a live site, the command runs on its server.
export const createWpCliTool = ( live?: Pick< LiveSiteAccess, 'drafts' > ) =>
	defineTool(
		'wp_cli',
		live ? liveDescription( live.drafts ) : LOCAL_DESCRIPTION,
		{
			nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
			command: Type.String( { description: COMMAND_DESCRIPTION } ),
		},
		async ( args, context ) => {
			const site = await openSite( context, args.nameOrPath );
			const text = await runCommand( args.command, ( wpCliArgs ) =>
				site.wpCli( wpCliArgs, context.signal )
			);
			return { content: [ { type: 'text' as const, text } ] };
		},
		{
			promptSnippet: live
				? 'Run WP-CLI commands on the live site'
				: 'Run WP-CLI commands on a running site',
			title: () => __( 'Run a WP-CLI command' ),
			annotations: REMOTE_OVERWRITE,
		}
	);

export const runWpCliTool = createWpCliTool();
