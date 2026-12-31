import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
	CliCommandError,
	runCliCommand,
	type ExecuteCliCommand,
} from '@studio/common/lib/cli-process';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import { readSite, readSitePath } from './site-path';
import { remoteSiteArg } from './sync';
import type { RemoteCheckpoint, SitesProviderId } from '@studio/providers';

/**
 * Checkpoints: save points of a local site's whole folder, database included, which the CLI keeps
 * outside the site (`cli/lib/checkpoints`). The apps act on them through the `studio checkpoint`
 * commands.
 */

export const checkpointOriginSchema = z.discriminatedUnion( 'kind', [
	// Saved at the start of a Studio Code prompt.
	z.object( { kind: z.literal( 'prompt' ), prompt: z.string() } ),
	z.object( {
		kind: z.literal( 'manual' ),
		name: z.string().optional(),
		savedBy: z.string().optional(),
	} ),
	z.object( { kind: z.literal( 'pull' ) } ),
	z.object( { kind: z.literal( 'import' ) } ),
	z.object( { kind: z.literal( 'restore' ) } ),
] );

export type CheckpointOrigin = z.infer< typeof checkpointOriginSchema >;

const checkpointSchema = z.object( {
	// Never reused for the site, even after its checkpoints are all deleted.
	id: z.string(),
	// ISO 8601, when it was saved.
	createdAt: z.string(),
	origin: checkpointOriginSchema,
} );

export type Checkpoint = z.infer< typeof checkpointSchema >;

async function getSiteFolder( siteId: string ): Promise< string > {
	const siteFolder = await readSitePath( siteId );
	if ( ! siteFolder ) {
		throw new Error( 'Site not found.' );
	}
	return siteFolder;
}

/** The site's checkpoints, newest first. */
export async function getCheckpoints(
	executeCliCommand: ExecuteCliCommand,
	siteId: string
): Promise< Checkpoint[] > {
	// Leave stdout out of the logs. The JSON list includes the prompts from the site's chats.
	return runCliCommand(
		executeCliCommand,
		[ 'checkpoint', 'list', '--path', await getSiteFolder( siteId ), '--format', 'json' ],
		z.array( checkpointSchema )
	);
}

const options = { logPrefix: 'checkpoint' };

/** Saves a manual checkpoint of the site now, named `name` when given. */
export async function createCheckpoint(
	executeCliCommand: ExecuteCliCommand,
	siteId: string,
	name?: string
): Promise< Checkpoint > {
	return runCliCommand(
		executeCliCommand,
		[
			'checkpoint',
			'create',
			'--path',
			await getSiteFolder( siteId ),
			...( name ? [ '--name', name ] : [] ),
		],
		checkpointSchema,
		options
	);
}

/**
 * Restores the site to the checkpoint, after saving its current state as "Before restore" unless
 * its latest checkpoint already holds it.
 */
export async function restoreCheckpoint(
	executeCliCommand: ExecuteCliCommand,
	siteId: string,
	checkpointId: string
): Promise< void > {
	await runCliCommand(
		executeCliCommand,
		[ 'checkpoint', 'restore', checkpointId, '--path', await getSiteFolder( siteId ) ],
		checkpointSchema,
		options
	);
}

export async function deleteCheckpoint(
	executeCliCommand: ExecuteCliCommand,
	siteId: string,
	checkpointId: string
): Promise< void > {
	await runCliCommand(
		executeCliCommand,
		[ 'checkpoint', 'delete', checkpointId, '--path', await getSiteFolder( siteId ) ],
		z.object( { id: z.string() } ),
		options
	);
}

/** Deletes every checkpoint of the site, manual ones included. */
export async function deleteAllCheckpoints(
	executeCliCommand: ExecuteCliCommand,
	siteId: string
): Promise< void > {
	await runCliCommand(
		executeCliCommand,
		[ 'checkpoint', 'delete', '--all', '--path', await getSiteFolder( siteId ) ],
		z.object( {} ),
		options
	);
}

/** The bytes the site's checkpoints use. */
export async function getCheckpointStorage( siteId: string ): Promise< number > {
	// The folder is named after the stored site, never after the id as it came in a request.
	const site = await readSite( siteId );
	if ( ! site ) {
		throw new Error( 'Site not found.' );
	}
	const folder = path.join( getCheckpointsDirectory(), site.id );
	const names = await fs.readdir( folder ).catch( ( error: NodeJS.ErrnoException ) => {
		if ( error.code === 'ENOENT' ) {
			return [];
		}
		throw error;
	} );
	const sizes = await Promise.all(
		names.map( async ( name ) => ( await fs.stat( path.join( folder, name ) ) ).size )
	);
	return sizes.reduce( ( total, size ) => total + size, 0 );
}

const serverCheckpointSchema = z.object( {
	id: z.string(),
	createdAt: z.iso.datetime(),
	contents: z.array( z.enum( [ 'database', 'plugins', 'themes', 'drop-in' ] ) ),
	savedBefore: z.enum( [ 'push', 'restore' ] ).optional(),
	unknownOrigin: z.object( { path: z.string() } ).optional(),
} );

// Only an error's message reaches the app, so the CLI's code for it goes there too: the app words the
// causes it knows itself.
async function withErrorCode< T >( run: Promise< T > ): Promise< T > {
	try {
		return await run;
	} catch ( error ) {
		if ( error instanceof CliCommandError && error.lastErrorCode ) {
			throw Object.assign(
				new Error( `[${ error.lastErrorCode }] ${ error.lastErrorMessage ?? '' }` ),
				{ expected: error.expected }
			);
		}
		throw error;
	}
}

/** What pushes of the site left on the connected live site's server, newest first. */
export async function getServerCheckpoints(
	execute: ExecuteCliCommand,
	siteId: string,
	provider: SitesProviderId,
	remoteSiteId: string | number
): Promise< RemoteCheckpoint[] > {
	return withErrorCode(
		runCliCommand(
			execute,
			[
				'checkpoint',
				'list',
				'--path',
				await getSiteFolder( siteId ),
				'--remote-site',
				remoteSiteArg( { provider, id: remoteSiteId } ),
				'--format',
				'json',
			],
			z.array( serverCheckpointSchema )
		)
	);
}

/** Restores the live site to the checkpoint, after saving what that replaces as another one. */
export async function restoreServerCheckpoint(
	execute: ExecuteCliCommand,
	siteId: string,
	provider: SitesProviderId,
	remoteSiteId: string | number,
	checkpointId: string
): Promise< void > {
	await withErrorCode(
		runCliCommand(
			execute,
			[
				'checkpoint',
				'restore',
				checkpointId,
				'--path',
				await getSiteFolder( siteId ),
				'--remote-site',
				remoteSiteArg( { provider, id: remoteSiteId } ),
				'--yes',
			],
			z.object( { undoId: z.string() } ),
			options
		)
	);
}
