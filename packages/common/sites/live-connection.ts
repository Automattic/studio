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

/**
 * The address that signs an app's preview in to a live site, through `studio code sign-in-preview`:
 * for the app at `origin`, which frames the site, or for an app that shows the site itself. Resolves
 * null when the site can't be signed in to.
 */
export async function signInLivePreview(
	execute: ExecuteCliCommand,
	remoteSite: string,
	origin?: string
): Promise< string | null > {
	const { url } = await runCliCommand(
		execute,
		[ 'code', 'sign-in-preview', remoteSite, ...( origin ? [ '--origin', origin ] : [] ) ],
		z.object( { url: z.string().nullable() } )
	);
	return url;
}
