import { Readable } from 'node:stream';
import { openLiveSite } from '@studio/common/sites/remote-sites';
import { parseRemoteSite } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __, sprintf } from '@wordpress/i18n';
import { LoggerError } from 'cli/lib/logger-error';
import { trackSshShellProblem } from 'cli/lib/track-ssh-shell-problem';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import type { Socket } from 'node:net';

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
	const live = await openLiveSite( getProviderServices( provider ), identifier, {
		onProblem: trackSshShellProblem,
	} );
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
