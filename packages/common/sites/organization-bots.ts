import fs from 'node:fs/promises';
import path from 'node:path';
import { runCliCommand, type ExecuteCliCommand } from '@studio/common/lib/cli-process';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import { z } from 'zod';

// An organization lives in one WordPress, its home. For someone alone in WordPress Studio, that's
// a hidden WordPress on their computer. It says which bots there are and where their files are;
// Studio keeps that answer, so a chat without bots never waits for WordPress.

const organizationBotsSchema = z.array(
	z.object( {
		id: z.string(),
		name: z.string(),
		icon: z.string().optional(),
		// The model the bot runs on. Without one, Studio picks its default.
		model: z.string().optional(),
		files: z.array( z.object( { filename: z.string(), layer: z.string(), path: z.string() } ) ),
	} )
);

// Studio's own agent, as the home and its chats name it.
export const STUDIO_BOT = { id: 'studio', name: 'WordPress Studio' };

export type OrganizationBot = z.infer< typeof organizationBotsSchema >[ number ];

const getBotsPath = () => path.join( getOrganizationDirectory(), 'bots.json' );

/** The organization's bots as its home last listed them, without Studio's own agent. */
export async function readOrganizationBots(): Promise< OrganizationBot[] > {
	try {
		return organizationBotsSchema.parse( JSON.parse( await fs.readFile( getBotsPath(), 'utf8' ) ) );
	} catch {
		return [];
	}
}

export async function saveOrganizationBots( listed: unknown ): Promise< OrganizationBot[] > {
	const bots = organizationBotsSchema.parse( listed );
	await fs.writeFile( getBotsPath(), JSON.stringify( bots, null, '\t' ) );
	return bots;
}

/**
 * The bots a message can mention, for the apps, through `studio code organization`, which sets the
 * home up the first time. Studio's own agent is one once there's another. None unless
 * multiplayer is on.
 */
export async function getOrganizationBots(
	execute: ExecuteCliCommand
): Promise< { id: string; name: string; icon?: string }[] > {
	if ( ! isMultiplayerEnabled() ) {
		return [];
	}
	const bots = await runCliCommand( execute, [ 'code', 'organization' ], organizationBotsSchema );
	return bots.length
		? [ ...bots.map( ( { id, name, icon } ) => ( { id, name, icon } ) ), STUDIO_BOT ]
		: [];
}
