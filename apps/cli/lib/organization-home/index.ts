import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DEFAULT_PHP_VERSION, DEFAULT_WORDPRESS_VERSION } from '@studio/common/constants';
import { type ConfigSite } from '@studio/common/lib/config/schema';
import { downloadFile } from '@studio/common/lib/download-file';
import { pathExists, recursiveCopyDirectory } from '@studio/common/lib/fs-utils';
import { lockFileAsync, unlockFileAsync } from '@studio/common/lib/lockfile';
import { createPassword } from '@studio/common/lib/passwords';
import { getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import { saveOrganizationBots, type OrganizationBot } from '@studio/common/sites/organization-bots';
import { z } from 'zod';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { installFromZip } from 'cli/lib/dependency-management/install-from-zip';
import { getWordPressVersionPath } from 'cli/lib/dependency-management/paths';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { setUpSite } from 'cli/lib/wordpress-server-manager';
import { ANSWER_MARKER, HOME_MU_PLUGIN, LIST_BOTS, TAKE_TURN } from './php';
import type { SiteBot } from '@studio/agent/core/system-prompt';
import type { Logger } from 'cli/logger';

// Data Machine brings the Agents API, which keeps the bots, the chats' members and who answers.
const DATA_MACHINE = {
	version: '0.259.3',
	url: 'https://github.com/Extra-Chill/data-machine/releases/download/data-machine-v0.259.3/data-machine.zip',
	sha256: '699176dceb97c7c43fefc13d7f800864343356e51f5d8c058cdf5039ce04b123',
};

// WordPress has its own folder, because Data Machine keeps the bots' files beside it.
const getHomePath = () => path.join( getOrganizationDirectory(), 'wordpress' );
const getReadyPath = () => path.join( getOrganizationDirectory(), 'ready.json' );

// Never in Studio's config, so no list of sites has it. Nothing serves it either: Studio runs
// PHP in it, and the port only completes its address.
const getHomeSite = (): ConfigSite => ( {
	id: 'organization-home',
	name: 'Home',
	path: getHomePath(),
	port: 8880,
	phpVersion: DEFAULT_PHP_VERSION,
	// Data Machine names the site's default agent after its administrator.
	adminUsername: 'studio',
	isWpAutoUpdating: false,
} );

async function runHomeWp(
	args: string[],
	env?: NodeJS.ProcessEnv
): Promise< { stdout: string; stderr: string; exitCode: number } > {
	using command = await runWpCliCommand( getHomeSite(), args, { env } );
	const [ stdout, stderr, exitCode ] = await Promise.all( [
		command.response.stdoutText,
		command.response.stderrText,
		command.response.exitCode,
	] );
	return { stdout, stderr, exitCode };
}

async function runHomePhp( code: string, env?: NodeJS.ProcessEnv ): Promise< unknown > {
	const { stdout, stderr } = await runHomeWp( [ 'eval', code ], env );
	const answer = stdout.split( ANSWER_MARKER )[ 1 ];
	if ( answer === undefined ) {
		throw new Error( `The organization's WordPress failed: ${ ( stderr || stdout ).trim() }` );
	}
	return JSON.parse( answer );
}

async function installDataMachine() {
	const plugins = path.join( getHomePath(), 'wp-content', 'plugins' );
	const zip = path.join( getOrganizationDirectory(), 'data-machine.zip' );
	try {
		await downloadFile( DATA_MACHINE.url, zip );
		const hash = crypto.createHash( 'sha256' );
		await pipeline( createReadStream( zip ), hash );
		if ( hash.digest( 'hex' ) !== DATA_MACHINE.sha256 ) {
			throw new Error( 'The Data Machine download is damaged.' );
		}
		const target = path.join( plugins, 'data-machine' );
		await fs.rm( target, { recursive: true, force: true } );
		await installFromZip( zip, 'data-machine', target, ( folder ) =>
			pathExists( path.join( folder, 'data-machine.php' ) )
		);
	} finally {
		await fs.rm( zip, { force: true } );
	}
}

async function setUpHome( logger: Logger< string > ) {
	const site = getHomeSite();
	// `ready.json` is written last, so without it WordPress is new or half set up.
	if ( ! ( await pathExists( getReadyPath() ) ) ) {
		await fs.rm( site.path, { recursive: true, force: true } );
		await recursiveCopyDirectory( getWordPressVersionPath( DEFAULT_WORDPRESS_VERSION ), site.path );
		await keepSqliteIntegrationUpdated( site.path );
		await connectToDaemon();
		try {
			await setUpSite( { ...site, adminPassword: createPassword() }, logger, {
				wpVersion: DEFAULT_WORDPRESS_VERSION,
			} );
		} finally {
			await disconnectFromDaemon();
		}
	}
	// An update replaces the plugin and Studio's own file. The bots' files are outside WordPress.
	await installDataMachine();
	const muPlugins = path.join( site.path, 'wp-content', 'mu-plugins' );
	await fs.mkdir( muPlugins, { recursive: true } );
	await fs.writeFile( path.join( muPlugins, 'studio-organization.php' ), HOME_MU_PLUGIN );
	const { exitCode, stderr } = await runHomeWp( [ 'plugin', 'activate', 'data-machine' ] );
	if ( exitCode !== 0 ) {
		throw new Error( `Data Machine didn't start: ${ stderr.trim() }` );
	}
	await fs.writeFile( getReadyPath(), JSON.stringify( { dataMachine: DATA_MACHINE.version } ) );
}

async function isHomeReady(): Promise< boolean > {
	const ready = await fs.readFile( getReadyPath(), 'utf8' ).catch( () => '{}' );
	return JSON.parse( ready ).dataMachine === DATA_MACHINE.version;
}

/** Sets the organization's hidden WordPress up, or updates it, unless that's done. */
export async function ensureOrganizationHome( logger: Logger< string > ): Promise< void > {
	if ( await isHomeReady() ) {
		return;
	}
	await fs.mkdir( getOrganizationDirectory(), { recursive: true } );
	const lock = path.join( getOrganizationDirectory(), 'setup.lock' );
	// Another process may be setting it up, which takes about a minute.
	await lockFileAsync( lock, { wait: 5 * 60_000 } );
	try {
		if ( ! ( await isHomeReady() ) ) {
			await setUpHome( logger );
		}
	} finally {
		await unlockFileAsync( lock );
	}
}

/** Runs WP-CLI in the home, whose folder no command reaches by a site's path. */
export async function runOrganizationWpCli( args: string[] ): Promise< number > {
	using command = await runWpCliCommand( getHomeSite(), args, { stdio: 'inherit' } );
	return await command.exitCode;
}

/** The organization's bots as its home lists them now. */
export async function listOrganizationBots(): Promise< OrganizationBot[] > {
	return saveOrganizationBots( await runHomePhp( LIST_BOTS ) );
}

const homeTurnSchema = z.object( {
	agent: z.string(),
	runId: z.string(),
	claimToken: z.string(),
} );

/** A reply the home asked for. Only the holder of its claim can end it. */
export type HomeTurn = z.infer< typeof homeTurnSchema >;

export interface EndedHomeTurn {
	turn: HomeTurn;
	status: 'completed' | 'failed' | 'cancelled';
	reply?: string;
	mentions?: string[];
}

/** Ends a turn, sends a message, or both, and resolves with the chat and whose turn is next. */
export async function takeHomeTurn( input: {
	chat?: string;
	ended?: EndedHomeTurn;
	message?: string;
	mentions?: string[];
} ): Promise< { chat: string; turn: HomeTurn | null } > {
	// A file, because a long reply doesn't fit in an argument on Windows.
	const folder = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-organization-' ) );
	const file = path.join( folder, 'input.json' );
	try {
		await fs.writeFile(
			file,
			JSON.stringify( {
				...input,
				mentions: input.mentions ?? [],
				ended: input.ended && { ...input.ended, mentions: input.ended.mentions ?? [] },
			} ),
			{ mode: 0o600 }
		);
		return z
			.object( { chat: z.string(), turn: homeTurnSchema.nullable() } )
			.parse( await runHomePhp( TAKE_TURN, { STUDIO_ORGANIZATION_INPUT: file } ) );
	} finally {
		await fs.rm( folder, { recursive: true, force: true } );
	}
}

/** One of the bots, with its files as they are now. */
export async function readBotFiles( bot: OrganizationBot ): Promise< SiteBot > {
	const files = await Promise.all(
		bot.files.map( async ( file ) => ( {
			...file,
			content: ( await fs.readFile( file.path, 'utf8' ).catch( () => '' ) ).trim(),
		} ) )
	);
	return { name: bot.name, files: files.filter( ( { content } ) => content ) };
}
