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
		// What it's there to do, in the words of whoever added it.
		job: z.string().optional(),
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

// What the apps show of a bot.
export type ListedBot = Pick< OrganizationBot, 'id' | 'name' | 'icon' | 'job' >;

/** A bot to add, or with an id, one to change. */
export const botDraftSchema = z.object( {
	id: z.string().optional(),
	name: z.string().trim().min( 1 ),
	job: z.string().trim(),
} );
export type BotDraft = z.infer< typeof botDraftSchema >;

async function runOrganizationCommand(
	execute: ExecuteCliCommand,
	args: string[]
): Promise< ListedBot[] > {
	if ( ! isMultiplayerEnabled() ) {
		return [];
	}
	const bots = await runCliCommand( execute, [ 'code', ...args ], organizationBotsSchema );
	return bots.length
		? [ ...bots.map( ( { id, name, icon, job } ) => ( { id, name, icon, job } ) ), STUDIO_BOT ]
		: [];
}

/**
 * The bots a message can mention, for the apps, through `studio code organization`, which sets the
 * home up the first time. Studio's own agent is one once there's another. None unless
 * multiplayer is on.
 */
export const getOrganizationBots = ( execute: ExecuteCliCommand ) =>
	runOrganizationCommand( execute, [ 'organization' ] );

/** Adds or changes a bot, and resolves with the bots there are now. */
export const saveOrganizationBot = ( execute: ExecuteCliCommand, { id, name, job }: BotDraft ) =>
	runOrganizationCommand( execute, [
		'organization-bot',
		'save',
		...( id ? [ `--id=${ id }` ] : [] ),
		`--name=${ name }`,
		`--job=${ job }`,
	] );

/** Deletes a bot with its files, and resolves with the bots left. */
export const deleteOrganizationBot = ( execute: ExecuteCliCommand, id: string ) =>
	runOrganizationCommand( execute, [ 'organization-bot', 'delete', `--id=${ id }` ] );
