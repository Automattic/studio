import { __, sprintf } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import type { SshTarget } from './address';

// POSIX single quotes: everything inside is literal, except a quote, which closes and reopens them.
export function shellQuote( value: string ): string {
	return `'${ value.replace( /'/g, `'\\''` ) }'`;
}

// How long a connection kept after a chat's turn waits for the next one.
export const KEPT_IDLE_SECONDS = 600;

// What Studio needs to reach a connected site: where it is, how PHP runs there, and where the site
// keeps its content.
export interface SshConnection extends SshTarget {
	php: string;
	contentDir: string;
	multisite?: true;
}

/**
 * Shell lines that set `$base` to where Studio keeps its files on the server: the login user's home,
 * unless the site's folder holds it, where the web server might serve them. WP Engine deletes what a
 * session writes outside the site's folder, and keeps `_wpeprivate` in it off the web. Cloudways
 * application users can write to `private_html` beside `public_html` even when their home is read-only.
 */
function studioBase( sitePath: string ): string {
	return `root=$(cd ${ shellQuote( sitePath ) } && pwd -P)
home=$(cd ~ && pwd -P)
private=$home/private_html
case "$home/" in "$root"/*) base=\${TMPDIR:-/tmp} ;; *) base=$home ;; esac
if [ -d "$root/_wpeprivate" ] && [ -w "$root/_wpeprivate" ]; then base=$root/_wpeprivate
elif [ ! -w "$home" ] && [ -d "$private" ] && [ ! -L "$private" ] && [ -w "$private" ] && [ -x "$private" ]; then
	case "$root/" in "$home/public_html/"*) base=$private ;; esac
fi`;
}

// Shell lines that set `$dir` to the folder of a push or pull named `run`.
export function syncFolder( sitePath: string, run: string ): string {
	return `${ studioBase( sitePath ) }
dir="$base/.studio-sync/"${ shellQuote( run ) }`;
}

/**
 * Shell lines that move into the site's folder and define `studio_wp`, which runs Studio's WP-CLI
 * there, the phar `prepareWpCli` named. Its global flags come before the command, where a server that
 * sets `WP_CLI_STRICT_ARGS_MODE` accepts them. Hosts such as WordPress.com and Pressable keep
 * WordPress itself in a folder of its own, which the site's `wp-load.php` links into.
 */
export function inSite(
	{ path, php }: Pick< SshConnection, 'path' | 'php' >,
	wpCli: string,
	// Loads the site's plugins and theme, which the agent's commands on a live site need. A sync
	// leaves them out, so that a broken plugin can't stop it.
	{ loadSite = false }: { loadSite?: boolean } = {}
): string {
	return `${ studioBase( path ) }
cd ${ shellQuote( path ) }
studio_core=
if [ ! -e wp-includes/version.php ] && [ -L wp-load.php ]; then
	studio_core=$(dirname "$(readlink wp-load.php)")
	case "$studio_core" in /*) ;; *) studio_core=${ shellQuote( path ) }/$studio_core ;; esac
fi
studio_wp() { ${ php } -d memory_limit=-1 "$base/.studio-sync/${ wpCli }" \${studio_core:+"--path=$studio_core"} $( [ "$(id -u)" != 0 ] || echo --allow-root )${
		loadSite ? '' : ' --skip-plugins --skip-themes'
	} "$@"; }`;
}

// WP-CLI output can be preceded by messages from plugins or the login shell.
export function wpJson( output: string ): unknown {
	const line = output
		.trim()
		.split( '\n' )
		.reverse()
		.find( ( candidate ) => candidate.startsWith( '{' ) );
	try {
		return line ? JSON.parse( line ) : undefined;
	} catch {
		return undefined;
	}
}

// What a command reads from stdin, on any connection. One made by this computer's `ssh` also takes
// a Node stream.
export type SshInput = Uint8Array | ReadableStream< Uint8Array >;

export interface RunOptions< Input = SshInput > {
	// Compresses what the connection carries, for output that isn't compressed already.
	compress?: boolean;
	signal?: AbortSignal;
	stdin?: Input;
	// Takes the output instead of the returned string.
	stdout?: WritableStream< Uint8Array >;
}

export interface SshResult {
	exitCode: number | null;
	stdout: string;
	stderr: string;
}

export interface Ssh< Input = SshInput > {
	// Runs a command over the shared connection.
	run( command: string, options?: RunOptions< Input > ): Promise< string >;
	// Runs a command over the shared connection and resolves with how it ended, whatever its exit
	// code: only failing to reach the server rejects.
	exec(
		command: string,
		options?: RunOptions< Input >
	): Promise< { exitCode: number } & SshResult >;
	// Runs a command that moves an archive, on a connection of its own: a shared one slows it to a
	// crawl.
	transfer( command: string, options?: RunOptions< Input > ): Promise< string >;
}

// Studio's own WP-CLI: its file name, `wp-cli-<the first 12 hex digits of its SHA-256>.phar`, and
// its bytes, read when the server doesn't have it.
export interface WpCliPhar< Input = SshInput > {
	name: string;
	content(): Promise< Input >;
}

/**
 * Puts Studio's WP-CLI on the server, in the folder Studio keeps there, unless it's there already,
 * and removes the ones older Studio versions put there. One WP-CLI everywhere behaves the same on
 * every server, whichever one the host installed. It also makes the drafts folder (unless
 * `withDrafts` is false) in the same SSH command as the check for WP-CLI, so a server that has
 * WP-CLI already costs one round trip. Resolves with the phar's name, for `inSite`, and the drafts
 * folder.
 */
export async function prepareWpCli< Input = SshInput >(
	// A connection without `transfer` uploads over the shared one.
	ssh: Pick< Ssh< Input >, 'run' > & Partial< Pick< Ssh< Input >, 'transfer' > >,
	site: Pick< SshConnection, 'destination' | 'path' | 'php' >,
	{ name, content }: WpCliPhar< Input >,
	withDrafts = true
): Promise< { name: string; drafts: string } > {
	const phar = `"$base/.studio-sync/${ name }"`;
	const lines = (
		await ssh.run( `${ studioBase( site.path ) }
${
	withDrafts
		? `mkdir -p "$base/.studio-sync/drafts"
printf '%s\\n' "$base/.studio-sync/drafts"`
		: ''
}
if ! command -v ${ site.php.split( ' ' )[ 0 ] } >/dev/null 2>&1; then echo php
elif [ -s ${ phar } ]; then echo ready
else echo upload
fi` )
	)
		.trim()
		.split( '\n' );
	const state = lines.pop();
	const drafts = ( withDrafts && lines.pop() ) || '';
	if ( state === 'php' ) {
		throw new RemoteSiteError(
			sprintf(
				// translators: 1: a command, such as php, 2: an SSH destination, such as deploy@example.com
				__(
					'Studio runs WP-CLI on the server with PHP, but %2$s has no %1$s command. Install PHP there, or set the command that runs it when you connect the site.'
				),
				site.php,
				site.destination
			),
			'ssh_php'
		);
	}
	if ( state !== 'ready' ) {
		// Under a name of its own until it's whole: two chats, or a chat and a push, can upload at once.
		const upload = `set -e
${ studioBase( site.path ) }
mkdir -p "$base/.studio-sync"
cat > ${ phar }.$$.part
mv ${ phar }.$$.part ${ phar }
for old in "$base"/.studio-sync/wp-cli-*.phar; do [ "$old" = ${ phar } ] || rm -f "$old"; done`;
		const options = { stdin: await content() };
		await ( ssh.transfer ? ssh.transfer( upload, options ) : ssh.run( upload, options ) );
	}
	return { name, drafts };
}
