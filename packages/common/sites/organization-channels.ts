import fs from 'node:fs/promises';
import path from 'node:path';
import { runCliCommand, type ExecuteCliCommand } from '@studio/common/lib/cli-process';
import { lockFileAsync, unlockFileAsync } from '@studio/common/lib/lockfile';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { CHANNEL_INSTRUCTIONS_MAX_LENGTH } from './channel-instructions';
import { replaceFile } from './organization-bots';

const channelId = z.string().regex( /^[1-9]\d*$/ );
const channelName = z.string().trim().min( 1 ).max( 255 );
const instructions = z.string().max( CHANNEL_INSTRUCTIONS_MAX_LENGTH );
const channels = z.array(
	z.object( { id: channelId, name: channelName, instructions: instructions.optional() } )
);
export type OrganizationChannel = z.infer< typeof channels >[ number ];

export const organizationChannelChangeSchema = z.discriminatedUnion( 'action', [
	z.object( {
		action: z.literal( 'create' ),
		name: channelName,
		instructions: instructions.optional(),
	} ),
	z.object( {
		action: z.literal( 'update' ),
		id: channelId,
		name: channelName,
		instructions: instructions.optional(),
	} ),
	z.object( { action: z.literal( 'delete' ), id: channelId } ),
] );
export type OrganizationChannelChange = z.infer< typeof organizationChannelChangeSchema >;
const result = z.object( { channels, created: channels.element.optional() } );
export type OrganizationChannelResult = z.infer< typeof result >;

export async function withOrganizationLock< T >(
	name: string,
	run: () => Promise< T >
): Promise< T > {
	await fs.mkdir( getOrganizationDirectory(), { recursive: true } );
	const lock = path.join( getOrganizationDirectory(), name );
	await lockFileAsync( lock, { wait: 5 * 60_000 } );
	try {
		return await run();
	} finally {
		await unlockFileAsync( lock );
	}
}

const getPath = () => path.join( getOrganizationDirectory(), 'channels.json' );

export async function readOrganizationChannels(): Promise< OrganizationChannel[] > {
	try {
		return channels.parse( JSON.parse( await fs.readFile( getPath(), 'utf8' ) ) );
	} catch {
		return [];
	}
}

export async function saveOrganizationChannels(
	response: unknown
): Promise< OrganizationChannelResult > {
	const saved = result.parse( response );
	await replaceFile( getPath(), JSON.stringify( saved.channels, null, '\t' ) );
	return saved;
}

export const getOrganizationChannels = async () =>
	isMultiplayerEnabled() ? readOrganizationChannels() : [];

export async function changeOrganizationChannel(
	execute: ExecuteCliCommand,
	change: OrganizationChannelChange
) {
	if ( ! isMultiplayerEnabled() ) throw new Error( __( 'Multiplayer mode is off.' ) );
	return runCliCommand(
		execute,
		[ 'code', 'organization-channel', `--input=${ JSON.stringify( change ) }` ],
		result
	);
}
