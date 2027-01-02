import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, REMOTE_OVERWRITE } from './define-tool';
import { openSite, type SiteAccess } from '@studio/agent/core/site-access';
import { ToolError } from './tool-error';
import {
	getUnsupportedWpCliPostContentMessage,
	runWithPostContentReview,
} from './wp-cli-post-content';
import { guardWpCliPostContentWrite, rememberWpCliPostContent } from './live-post-content';
import type { LiveSiteAccess } from '@studio/providers';

// Split a shell-ish command into args, respecting quotes. Quotes are only
// recognized at arg start or right after `=` so values like `Ember & Oak`
// in `--post_title="Ember & Oak"` come through whole.
function splitBasicCommandArgs( command: string ): string[] {
	const args: string[] = [];
	let current = '';
	let inQuote: string | null = null;

	for ( let i = 0; i < command.length; i++ ) {
		const char = command[ i ];

		if ( inQuote ) {
			if ( char === inQuote ) {
				inQuote = null;
			} else {
				current += char;
			}
		} else if (
			( char === '"' || char === "'" ) &&
			( current === '' || current.endsWith( '=' ) )
		) {
			inQuote = char;
		} else if ( /\s/.test( char ) ) {
			if ( current ) {
				args.push( current );
				current = '';
			}
		} else {
			current += char;
		}
	}

	if ( current ) {
		args.push( current );
	}

	return args;
}

function stripMatchingOuterQuotes( value: string ): string {
	if ( value.length < 2 ) {
		return value;
	}

	const firstChar = value[ 0 ];
	const lastChar = value[ value.length - 1 ];
	if ( ( firstChar === '"' || firstChar === "'" ) && firstChar === lastChar ) {
		return value.slice( 1, -1 );
	}

	return value;
}

// The value of a quoted argument starting at `text[ 0 ]`, read as a shell
// would: single quotes are literal, and inside double quotes a backslash
// escapes `"`, `\\`, `$` and backticks. `end` is the closing quote's index.
function readQuoted( text: string ): { value: string; end: number } | null {
	const quote = text[ 0 ];
	let value = '';
	for ( let i = 1; i < text.length; i++ ) {
		const char = text[ i ];
		if ( char === quote ) {
			return { value, end: i };
		}
		if ( quote === '"' && char === '\\' && /["\\$`]/.test( text[ i + 1 ] ?? '' ) ) {
			value += text[ ++i ];
		} else {
			value += char;
		}
	}
	return null;
}

// Quoted post_content needs trailing flags split out (e.g. `--porcelain`
// after the closing quote); unquoted block markup is treated as a single
// literal arg through end-of-command. A quote can also wrap the whole
// argument (`'--post_content=...'`).
function splitPostContentCommandArgs( command: string, postContentIndex: number ): string[] {
	const postContentMarker = '--post_content=';
	let prefix = command.slice( 0, postContentIndex ).trimEnd();
	let postContentTail = command.slice( postContentIndex + postContentMarker.length ).trim();
	const wrappingQuote = prefix.slice( -1 );
	if (
		( wrappingQuote === '"' || wrappingQuote === "'" ) &&
		/(^|\s)$/.test( prefix.slice( 0, -1 ) )
	) {
		prefix = prefix.slice( 0, -1 );
		postContentTail = wrappingQuote + postContentTail;
	}
	const prefixArgs = splitBasicCommandArgs( prefix.trim() );

	if ( ! postContentTail ) {
		return [ ...prefixArgs, postContentMarker ];
	}

	const quote = postContentTail[ 0 ];
	if ( quote === '"' || quote === "'" ) {
		const quoted = readQuoted( postContentTail );
		if ( quoted ) {
			const suffix = postContentTail.slice( quoted.end + 1 ).trim();
			return [
				...prefixArgs,
				`${ postContentMarker }${ quoted.value }`,
				...splitBasicCommandArgs( suffix ),
			];
		}
	}

	// No closing quote — large block content is commonly emitted without shell
	// quoting; treat everything after the marker as a single literal argument.
	return [
		...prefixArgs,
		`${ postContentMarker }${ stripMatchingOuterQuotes( postContentTail ) }`,
	];
}

export function splitCommandArgs( command: string ): string[] {
	const postContentMarker = '--post_content=';
	const postContentIndex = command.indexOf( postContentMarker );

	if ( postContentIndex !== -1 ) {
		return splitPostContentCommandArgs( command, postContentIndex );
	}

	return splitBasicCommandArgs( command );
}

// LLMs sometimes emit en/em dashes (`‐porcelain`, `–color`); WP-CLI silently
// ignores them, so reject up-front and let the agent retry with ASCII hyphens.
function getUnsupportedWpCliOptionMessage( args: string[] ): string | null {
	const unsupportedOption = args.find( ( arg ) => /^[‐-―]\S+/.test( arg ) );
	if ( ! unsupportedOption ) {
		return null;
	}
	return `Unsupported WP-CLI option "${ unsupportedOption }": use ASCII hyphens, for example "--porcelain", not a typographic dash.`;
}

const QUOTED = /"(?:[^"\\]|\\.)*"|'[^']*'/g;

// WP-CLI takes what follows `&&`, `;` or `|` as more arguments of the first command, so
// `post update 12 page.html && post delete 11` also writes the page over post 11. Quoted text, and
// post content without quotes, which runs to the end, can hold any of them.
function joinsCommands( command: string ): boolean {
	const [ unquoted ] = command.replace( QUOTED, '""' ).split( /--post_content=(?!")/ );
	return /\s(&&|\|\|?)\s|;(\s|$)/.test( unquoted );
}

// WordPress saves a post and then reports a failure when the template the post already has isn't one
// the theme offers, as on every WooCommerce shop page. Its own fallback is the default template.
function refusedCurrentTemplate( args: string[], stderr: string ): boolean {
	return (
		args[ 0 ] === 'post' &&
		args[ 1 ] === 'update' &&
		args.slice( 2 ).filter( ( arg ) => /^\d+$/.test( arg ) ).length === 1 &&
		! args.some( ( arg ) => arg.startsWith( '--page_template=' ) ) &&
		stderr.includes( 'Invalid page template.' )
	);
}

// Runs the command as literal arguments, and reports its output, or throws it when it failed.
async function runCommand(
	observed: Map< string, string >,
	command: string,
	site: SiteAccess,
	signal?: AbortSignal
) {
	const notes: string[] = [];
	try {
		if ( joinsCommands( command ) ) {
			throw new Error(
				'Nothing was run: each `wp_cli` call takes one WP-CLI command, without `&&`, `;` or `|`. Run each command in its own call.'
			);
		}
		const wpCliArgs = splitCommandArgs( command );
		const unsupportedOptionMessage = getUnsupportedWpCliOptionMessage( wpCliArgs );
		if ( unsupportedOptionMessage ) {
			throw new Error( unsupportedOptionMessage );
		}
		const unsupportedPostContentMessage = getUnsupportedWpCliPostContentMessage( wpCliArgs );
		if ( unsupportedPostContentMessage ) {
			throw new Error( unsupportedPostContentMessage );
		}

		await guardWpCliPostContentWrite( observed, site, wpCliArgs, signal );
		const output = await runWithPostContentReview(
			wpCliArgs,
			site,
			async ( args ) => {
				let { exitCode, stdout, stderr } = await site.wpCli( args, signal );
				if ( exitCode !== 0 && refusedCurrentTemplate( args, stderr ) ) {
					( { exitCode, stdout, stderr } = await site.wpCli(
						[ ...args, '--page_template=default' ],
						signal
					) );
				}

				let output = '';
				if ( stdout ) {
					output += stdout;
				}
				if ( stderr ) {
					output += ( output ? '\n' : '' ) + `stderr: ${ stderr }`;
				}
				if ( exitCode !== 0 ) {
					output += `\nExit code: ${ exitCode }`;
					throw new Error( output || `WP-CLI exited with code ${ exitCode }` );
				}
				await rememberWpCliPostContent( observed, site, args, stdout );
				return output || 'Command completed with no output.';
			},
			notes,
			signal
		);
		return {
			content: [ ...output, ...notes ].map( ( text ) => ( { type: 'text' as const, text } ) ),
		};
	} catch ( error ) {
		throw new ToolError(
			[
				`Failed to run WP-CLI command: ${
					error instanceof Error ? error.message : String( error )
				}`,
				...notes,
			].join( '\n' ),
			error
		);
	}
}

// The verbs WP-CLI commands read with, as in `option get` or `post meta list`.
const READING_VERBS = new Set( [
	'check-update',
	'count',
	'exists',
	'get',
	'is-active',
	'is-installed',
	'list',
	'path',
	'pluck',
	'search',
	'status',
	'version',
] );

const COMMAND_DESCRIPTION =
	'The WP-CLI command to run (without the "wp" prefix). Example: "plugin list --status=active"';

const LITERAL_ARGUMENTS =
	'The command takes literal arguments, not shell syntax — never use shell substitution or shell syntax such as `$(cat file)`, backticks, pipes, redirection, or environment variables to provide post content. ';

const LOCAL_DESCRIPTION =
	'Runs a WP-CLI command on a specific WordPress site. The site must be running (site_start if needed). ' +
	'Examples: "plugin install woocommerce --activate", "option get blogname", "user list". ' +
	LITERAL_ARGUMENTS +
	"For large post content, write the markup to a scratch file inside the site directory and pass its path to `post create <file>` (or `post update <id> <file>`) — this avoids the OS command-length limit. Before updating an existing post's content, read its current live content with `post get <id> --field=post_content`; a leftover scratch file can be stale after the user edits the page in WordPress. For smaller content you may instead pass it inline with `--post_content=...` as the final argument. " +
	'Studio sites store their data in SQLite behind a MySQL emulation layer (the database file is `<site-path>/wp-content/database/.ht.sqlite`), so `db query` takes regular MySQL queries, and `db tables` and `db search` work too. Table names start with the site prefix that `db prefix` prints. `db export` writes a SQLite file, not a MySQL dump: use site_export to get a `.sql` file for a MySQL host. ' +
	'Users can browse the database themselves with phpMyAdmin from the site overview in the Studio app while the site is running, or with `sqlite3 <site-path>/wp-content/database/.ht.sqlite` (pre-installed on macOS).';

const liveDescription = ( drafts: string ) =>
	'Runs a WP-CLI command on the live site, on its server, with its plugins and theme loaded. ' +
	'Examples: "option get blogname", "post list --post_type=page", "plugin list". ' +
	LITERAL_ARGUMENTS +
	`For post content, write the markup with Write to a file in the drafts folder (${ drafts }) and pass its path to \`post create <file>\` (or \`post update <id> <file>\`). Before updating an existing post's content, read its current live content with \`post get <id> --field=post_content\`. ` +
	'The site runs MySQL or MariaDB.';

// On a live site, the command runs on its server.
export const createWpCliTool = ( live?: Pick< LiveSiteAccess, 'drafts' > ) => {
	const observed = new Map< string, string >();
	return defineTool(
		'wp_cli',
		live ? liveDescription( live.drafts ) : LOCAL_DESCRIPTION,
		{
			nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
			command: Type.String( { description: COMMAND_DESCRIPTION } ),
		},
		async ( args, context ) => {
			const site = await openSite( context, args.nameOrPath );
			return runCommand( observed, args.command, site, context.signal );
		},
		{
			promptSnippet: live
				? 'Run WP-CLI commands on the live site'
				: 'Run WP-CLI commands on a running site',
			title: () => __( 'Run a WP-CLI command' ),
			annotations: REMOTE_OVERWRITE,
			readsOnly: ( { command } ) =>
				command
					.trim()
					.split( /\s+/, 3 )
					.slice( 1 )
					.some( ( word ) => READING_VERBS.has( word ) ),
		}
	);
};
export const runWpCliTool = createWpCliTool();
