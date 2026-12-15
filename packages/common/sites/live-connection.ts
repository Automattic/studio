import { z } from 'zod';
import { runCliCommand, type ExecuteCliCommand } from '@studio/common/lib/cli-process';

// What `studio code connect` reports while it signs in to the site's server.
export const CONNECTING_PROGRESS = 'connecting';

/**
 * Opens a live site's connection ahead of a chat turn, through `studio code connect`, and leaves it
 * open for the turn. `onConnecting` runs when it signs in, rather than reusing a connection still
 * open. Resolves with whether the site can be reached that way. On Windows, whose SSH can't share a
 * connection between processes, it opens nothing and resolves false: the turn signs in itself.
 */
export async function connectLiveSite(
	execute: ExecuteCliCommand,
	remoteSite: string,
	onConnecting?: () => void
): Promise< boolean > {
	if ( process.platform === 'win32' ) {
		return false;
	}
	const { connected } = await runCliCommand(
		execute,
		[ 'code', 'connect', remoteSite ],
		z.object( { connected: z.boolean() } ),
		{
			onProgress: ( message ) => {
				if ( message === CONNECTING_PROGRESS ) onConnecting?.();
			},
		}
	);
	return connected;
}
