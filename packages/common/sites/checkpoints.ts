import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { runCliCommand, type ExecuteCliCommand } from '@studio/common/lib/cli-process';
import { getCheckpointsDirectory } from '@studio/common/lib/well-known-paths';
import { readSitePath } from './site-path';

/**
 * Checkpoints: save points of a local site's whole folder, database included, which the CLI keeps
 * outside the site (`cli/lib/checkpoints`). The apps act on single checkpoints through the
 * `studio checkpoint` commands, and on a site's or every site's checkpoints as whole folders.
 */

export const checkpointOriginSchema = z.discriminatedUnion( 'kind', [
	// Saved at the start of a Studio Code prompt, with the prompt and its chat's title then.
	z.object( { kind: z.literal( 'prompt' ), prompt: z.string(), chatTitle: z.string() } ),
	z.object( { kind: z.literal( 'manual' ), name: z.string().optional() } ),
	z.object( { kind: z.literal( 'pull' ) } ),
	z.object( { kind: z.literal( 'import' ) } ),
	z.object( { kind: z.literal( 'restore' ) } ),
] );

export type CheckpointOrigin = z.infer< typeof checkpointOriginSchema >;

export const checkpointSchema = z.object( {
	// Never reused for the site, even after its checkpoints are all deleted.
	id: z.string(),
	// ISO 8601, when it was saved. A later save it serves, finding the site unchanged, leaves it.
	createdAt: z.string(),
	origin: checkpointOriginSchema,
	// The bytes deleting it gives back: what no other checkpoint of the site holds.
	frees: z.number(),
} );

export type Checkpoint = z.infer< typeof checkpointSchema >;

async function getSiteFolder( siteId: string ): Promise< string > {
	const siteFolder = await readSitePath( siteId );
	if ( ! siteFolder ) {
		throw new Error( 'Site not found.' );
	}
	return siteFolder;
}

const options = { logPrefix: 'checkpoint' };

/** The site's checkpoints, newest first. */
export async function getCheckpoints(
	executeCliCommand: ExecuteCliCommand,
	siteId: string
): Promise< Checkpoint[] > {
	return runCliCommand(
		executeCliCommand,
		[ 'checkpoint', 'list', '--path', await getSiteFolder( siteId ), '--format', 'json' ],
		z.array( checkpointSchema ),
		options
	);
}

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
export async function deleteAllCheckpoints( siteId: string ): Promise< void > {
	const folder = path.join( getCheckpointsDirectory(), siteId );
	// The id can come from a request, and must name one folder in the checkpoints folder.
	if ( path.dirname( folder ) !== getCheckpointsDirectory() ) {
		throw new Error( 'Invalid site id.' );
	}
	await fs.rm( folder, { recursive: true, force: true } );
}

/** Deletes every checkpoint of every site, also of sites no longer in Studio. */
export async function clearAllCheckpoints(): Promise< void > {
	await fs.rm( getCheckpointsDirectory(), { recursive: true, force: true } );
}

/** The bytes every site's checkpoints use together. */
export async function getCheckpointStorage(): Promise< number > {
	const entries = await fs
		.readdir( getCheckpointsDirectory(), { recursive: true, withFileTypes: true } )
		.catch( ( error: NodeJS.ErrnoException ) => {
			if ( error.code === 'ENOENT' ) {
				return [];
			}
			throw error;
		} );
	const sizes = await Promise.all(
		entries
			.filter( ( entry ) => entry.isFile() )
			.map( async ( entry ) => ( await fs.stat( path.join( entry.parentPath, entry.name ) ) ).size )
	);
	return sizes.reduce( ( total, size ) => total + size, 0 );
}
