import { z } from 'zod';
import { runCliCommand, type ExecuteCliCommand } from '@studio/common/lib/cli-process';

/**
 * Opens a live site's connection ahead of a chat turn, through `studio code connect`, and leaves it
 * open for the turn. Resolves with whether the site can be reached that way.
 */
export async function connectLiveSite(
	execute: ExecuteCliCommand,
	remoteSite: string
): Promise< boolean > {
	const { connected } = await runCliCommand(
		execute,
		[ 'code', 'connect', remoteSite ],
		z.object( { connected: z.boolean() } )
	);
	return connected;
}
