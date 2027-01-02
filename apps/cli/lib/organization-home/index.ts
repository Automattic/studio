import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DEFAULT_PHP_VERSION, DEFAULT_WORDPRESS_VERSION } from '@studio/common/constants';
import { type ConfigSite } from '@studio/common/lib/config/schema';
import { downloadFile } from '@studio/common/lib/download-file';
import { pathExists, recursiveCopyDirectory } from '@studio/common/lib/fs-utils';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { isNetworkError } from '@studio/common/lib/network-utils';
import { createPassword } from '@studio/common/lib/passwords';
import { getRemoteSites, getSavedRemoteSites } from '@studio/common/lib/remote-sites';
import { SITE_FILE_ACCESS_ALL_FILES } from '@studio/common/lib/site-file-access';
import { listAiSessions } from '@studio/agent/node/sessions/store';
import { updateConfig } from '@studio/common/lib/config/store';
import type { BotSkill } from '@studio/common/sites/bot-skills';
import {
	getOrganizationDirectory,
	getSessionsDirectory,
} from '@studio/common/lib/well-known-paths';
import { STUDIO_BOT, isBotOnSite } from '@studio/common/sites/bots';
import { getLiveSiteToolPolicy } from '@studio/common/sites/bot-tools';
import {
	chatMemberPoliciesSchema,
	getAboutYouPath,
	isOrganizationListed,
	readAutomations,
	readOrganizationBots,
	replaceFile,
	saveAutomations,
	saveOrganizationBots,
	type Automation,
	type BotChange,
	type ChatMemberPolicies,
	type ChatMembersInput,
	type OrganizationBot,
} from '@studio/common/sites/organization-bots';
import {
	organizationChannelChangeSchema,
	saveOrganizationChannels,
	readOrganizationChannels,
	withOrganizationLock as withLock,
	type OrganizationChannelChange,
} from '@studio/common/sites/organization-channels';
import {
	knowledgeResultSchema,
	knowledgePageSummarySchema,
	type KnowledgeRequest,
} from '@studio/common/sites/knowledge';
import type { LocalSiteBot } from '@studio/common/sites/site-agents';
import { addBotToSite } from '@studio/common/sites/remote-sites';
import { APP_CLIENT } from '@studio/agent/core/clients';
import { parseRemoteSite, type AgentClient } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { connectToDaemon, isProcessRunning, stopProcess } from 'cli/lib/daemon-client';
import { installFromZip } from 'cli/lib/dependency-management/install-from-zip';
import { getWordPressVersionPath } from 'cli/lib/dependency-management/paths';
import { getAvailablePorts } from 'cli/lib/native-php/worker-ports';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { keepSqliteIntegrationUpdated } from 'cli/lib/sqlite-integration';
import { getProcessName, setUpSite, startHiddenServer } from 'cli/lib/wordpress-server-manager';
import { ExpectedLoggerError, PlainLoggerError } from 'cli/lib/logger-error';
import { Logger } from 'cli/logger';
import { getMentions } from '@studio/agent/protocol/bot-mention';
import { HOME_HEADER, HOME_MU_PLUGIN } from './php';
import type { ChartMaker } from '@studio/agent/core/tools/make-chart';
import type {
	Automations,
	Knowledge,
	MemoryChange,
	SiteBot,
} from '@studio/agent/core/system-prompt';

// The plugins WordPress.com installs for a site's agent too. Data Machine brings the Agents API,
// which keeps the bots, the chats' members and who answers. Intelligence keeps the knowledge the
// bots share.
export const PLUGINS = [
	{
		slug: 'data-machine',
		url: 'https://github.com/Extra-Chill/data-machine/releases/download/data-machine-v0.325.0/data-machine.zip',
		sha256: 'c1f4d585173e3b49db28acf886a374cca89e1a34d6a41b41ffde0d02bf319605',
	},
	{
		slug: 'intelligence',
		url: 'https://github.com/Automattic/intelligence/releases/download/v2.0.2/intelligence.zip',
		sha256: '0b07492376d5082e3ee14c9c2a9e83c35fba202f6d0c932bd1fa4d095931c16a',
	},
];

// What a finished setup leaves behind. A change to any of it updates the home.
const SETUP = crypto
	.createHash( 'sha256' )
	.update( JSON.stringify( [ PLUGINS, HOME_MU_PLUGIN ] ) )
	.digest( 'hex' );

const SERVER_PROCESS = 'studio-organization-home';

// WordPress has its own folder, because Data Machine keeps the bots' files beside it.
const getHomePath = () => path.join( getOrganizationDirectory(), 'wordpress' );
const getReadyPath = () => path.join( getOrganizationDirectory(), 'ready.json' );
// The running server's port and the secret its requests carry.
const getServerPath = () => path.join( getOrganizationDirectory(), 'server.json' );

// Never in Studio's config, so no list of sites has it.
const getHomeSite = (): ConfigSite => ( {
	// Its server's temporary files are named after the id, and each settings folder has its own home.
	id: `organization-home-${ crypto
		.createHash( 'sha256' )
		.update( getHomePath() )
		.digest( 'hex' )
		.slice( 0, 12 ) }`,
	name: 'Home',
	path: getHomePath(),
	port: 8880,
	phpVersion: DEFAULT_PHP_VERSION,
	// The bots' files are beside WordPress, and only Studio reaches the home.
	fileAccess: SITE_FILE_ACCESS_ALL_FILES,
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

const getZipPath = ( slug: string ) => path.join( getOrganizationDirectory(), `${ slug }.zip` );

async function downloadPlugin( { slug, url, sha256 }: ( typeof PLUGINS )[ number ] ) {
	const zip = getZipPath( slug );
	await downloadFile( url, zip ).catch( ( error ) => {
		throw isNetworkError( error )
			? new ExpectedLoggerError(
					__(
						'WordPress Studio couldn’t download what your bots need. Check your internet connection and try again.'
					)
			  )
			: error;
	} );
	const hash = crypto.createHash( 'sha256' );
	await pipeline( createReadStream( zip ), hash );
	if ( hash.digest( 'hex' ) !== sha256 ) {
		throw new Error( `The ${ slug } download is damaged.` );
	}
}

async function installPlugin( { slug }: ( typeof PLUGINS )[ number ] ) {
	const target = path.join( getHomePath(), 'wp-content', 'plugins', slug );
	await fs.rm( target, { recursive: true, force: true } );
	await installFromZip( getZipPath( slug ), slug, target, ( folder ) =>
		pathExists( path.join( folder, `${ slug }.php` ) )
	);
}

// All of them, even when one fails, so none is still at it once the lock is released.
async function forPlugins(
	plugins: typeof PLUGINS,
	run: ( plugin: ( typeof PLUGINS )[ number ] ) => Promise< void >
) {
	const failed = ( await Promise.allSettled( plugins.map( run ) ) ).find(
		( { status } ) => status === 'rejected'
	);
	if ( failed ) {
		throw ( failed as PromiseRejectedResult ).reason;
	}
}

async function setUpHome( logger: Logger< string > ) {
	const site = getHomeSite();
	const { plugins: installed = [] } = await readReady();
	const plugins = PLUGINS.filter( ( { sha256 } ) => ! installed.includes( sha256 ) );
	try {
		// First, so an update that can't download leaves the bots working as they were.
		await forPlugins( plugins, downloadPlugin );
		// `ready.json` is written last, so without it WordPress is new or half set up.
		if ( ! ( await pathExists( getReadyPath() ) ) ) {
			// Left by a setup that was stopped.
			await stopProcess( getProcessName( site.id ) );
			await fs.rm( site.path, { recursive: true, force: true } );
			await recursiveCopyDirectory(
				getWordPressVersionPath( DEFAULT_WORDPRESS_VERSION ),
				site.path
			);
			await keepSqliteIntegrationUpdated( site.path );
			await setUpSite(
				{ ...site, adminUsername: 'studio', adminPassword: createPassword() },
				logger,
				{ wpVersion: DEFAULT_WORDPRESS_VERSION }
			);
		}
		// An update replaces the plugins and Studio's own file. The bots' files are outside WordPress.
		await stopProcess( SERVER_PROCESS );
		await forPlugins( plugins, installPlugin );
	} finally {
		await Promise.all(
			plugins.map( ( { slug } ) => fs.rm( getZipPath( slug ), { force: true } ) )
		);
	}
	const muPlugins = path.join( site.path, 'wp-content', 'mu-plugins' );
	await fs.mkdir( muPlugins, { recursive: true } );
	await fs.writeFile( path.join( muPlugins, '0-studio-organization.php' ), HOME_MU_PLUGIN );
	const { exitCode, stderr } = await runHomeWp( [
		'plugin',
		'activate',
		...PLUGINS.map( ( { slug } ) => slug ),
	] );
	if ( exitCode !== 0 ) {
		throw new Error( `The organization's plugins didn't start: ${ stderr.trim() }` );
	}
	// Studio's own agent, which a home that is being updated already has.
	if ( ( await runHomeWp( [ 'datamachine', 'agents', 'show', 'studio' ] ) ).exitCode !== 0 ) {
		const created = await runHomeWp( [
			'datamachine',
			'agents',
			'create',
			'studio',
			'--name=WordPress Studio',
			'--owner=1',
		] );
		if ( created.exitCode !== 0 ) {
			throw new Error(
				`The organization's Studio agent wasn't created: ${ created.stderr.trim() }`
			);
		}
	}
	// Automations saved with an earlier Data Machine can't run until their steps have today's name.
	const migration = await runHomeWp( [
		'datamachine',
		'migrate',
		'run',
		'--id=flows.message-step',
	] );
	if ( migration.exitCode !== 0 ) {
		throw new Error( `The automations couldn't be updated: ${ migration.stderr.trim() }` );
	}
	await replaceFile(
		getReadyPath(),
		JSON.stringify( { setup: SETUP, plugins: PLUGINS.map( ( { sha256 } ) => sha256 ) } )
	);
}

const readySchema = z.object( { setup: z.string(), plugins: z.array( z.string() ) } ).partial();

// What the last finished setup left. One that can't be read is out of date.
async function readReady(): Promise< z.infer< typeof readySchema > > {
	try {
		return readySchema.parse( JSON.parse( await fs.readFile( getReadyPath(), 'utf8' ) ) );
	} catch {
		return {};
	}
}

/** Whether the home is set up, as this version of Studio does it, and has listed its bots. */
export const isHomeReady = async () =>
	( await readReady() ).setup === SETUP && ( await isOrganizationListed() );

const withHomeLock = < T >( run: () => Promise< T > ) => withLock( 'setup.lock', run );

// A chat can still be running when it's turned off.
function assertMultiplayerEnabled() {
	if ( ! isMultiplayerEnabled() ) {
		throw new Error( __( 'Multiplayer mode is off.' ) );
	}
}

/** Sets the organization's hidden WordPress up, or updates it, unless that's done. */
export async function ensureOrganizationHome( logger: Logger< string > ): Promise< void > {
	if ( await isHomeReady() ) {
		return;
	}
	const updated = await withHomeLock( async () => {
		if ( ( await readReady() ).setup === SETUP ) {
			return false;
		}
		assertMultiplayerEnabled();
		await connectToDaemon();
		await setUpHome( logger );
		return true;
	} );
	// Another version may list its bots in another way.
	if ( updated || ! ( await isOrganizationListed() ) ) {
		await listOrganizationBots();
	}
}

const serverSchema = z.object( { port: z.number(), secret: z.string() } );

async function readRunningServer() {
	if ( ! ( await isProcessRunning( SERVER_PROCESS ) ) ) {
		return undefined;
	}
	const file = await fs.readFile( getServerPath(), 'utf8' ).catch( () => 'null' );
	return serverSchema.safeParse( JSON.parse( file ) ).data;
}

// Keeps running once started, so a request takes a fraction of starting WordPress for it.
async function getServer( logger: Logger< string > ) {
	return (
		( await readRunningServer() ) ??
		withHomeLock( async () => {
			const running = await readRunningServer();
			if ( running ) {
				return running;
			}
			assertMultiplayerEnabled();
			await connectToDaemon();
			await stopProcess( SERVER_PROCESS );
			// Any free port outside the ones sites get, since a stopped site still needs its own.
			const [ port ] = await getAvailablePorts( 1 );
			const server = {
				port,
				secret: crypto.randomBytes( 32 ).toString( 'hex' ),
			};
			await fs.rm( getServerPath(), { force: true } );
			await startHiddenServer( SERVER_PROCESS, { ...getHomeSite(), port: server.port }, logger );
			// Last, so another process waits for the lock until the server answers.
			await fs.writeFile( getServerPath(), JSON.stringify( server ), { mode: 0o600 } );
			return server;
		} )
	);
}

/** Stops the home's server, unless multiplayer was turned on again. */
export async function stopOrganizationHome(): Promise< void > {
	await withHomeLock( async () => {
		if ( ! isMultiplayerEnabled() && ( await pathExists( getServerPath() ) ) ) {
			await connectToDaemon();
			await stopProcess( SERVER_PROCESS );
			await fs.rm( getServerPath(), { force: true } );
		}
	} );
}

const answerSchema = z.object( { result: z.unknown().optional(), error: z.string().optional() } );

async function askHome(
	input: {
		do:
			| 'bots'
			| 'save'
			| 'delete'
			| 'export'
			| 'moved'
			| 'memory'
			| 'save-skill'
			| 'knowledge'
			| 'render-chart'
			| 'automations'
			| 'turn'
			| 'members'
			| 'channel';
	} & Record< string, unknown >
) {
	const { port, secret } = await getServer( new Logger() );
	const response = await fetch( `http://localhost:${ port }/`, {
		method: 'POST',
		headers: { [ HOME_HEADER ]: secret },
		body: JSON.stringify( {
			...input,
			timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
		} ),
		signal: AbortSignal.timeout( 60_000 ),
	} );
	const body = await response.text();
	if ( ! response.headers.has( HOME_HEADER ) ) {
		throw new Error( `The organization's WordPress failed (${ response.status }).` );
	}
	const { result, error } = answerSchema.parse( JSON.parse( body ) );
	if ( error ) {
		throw new Error( `The organization's WordPress failed: ${ error }` );
	}
	return result;
}

/** Runs WP-CLI in the home, whose folder no command reaches by a site's path. */
export async function runOrganizationWpCli( args: string[] ): Promise< number > {
	using command = await runWpCliCommand( getHomeSite(), args, { stdio: 'inherit' } );
	return await command.exitCode;
}

// One at a time, so an older list never replaces a newer one.
const askForBots = ( input: Parameters< typeof askHome >[ 0 ] ) =>
	withLock( 'bots.lock', async () => saveOrganizationBots( await askHome( input ) ) );

/** The organization's bots as its home lists them now. */
export async function listOrganizationBots(): Promise< OrganizationBot[] > {
	return askForBots( { do: 'bots' } );
}

/** Adds a bot, or changes the one with that id. Resolves with the bots there are now. */
export async function saveHomeBot( change: BotChange ): Promise< OrganizationBot[] > {
	return askForBots( { ...change, do: 'save' } );
}

/** Deletes a bot, its instructions and its memory. Resolves with the bots left. */
export async function deleteHomeBot( id: string ): Promise< OrganizationBot[] > {
	return removeFromHome( { id, do: 'delete' } );
}

// Says which site a bot may be on already, for when its move is interrupted.
const getMovePath = ( id: string ) => path.join( getOrganizationDirectory(), `moving-${ id }` );

// The site of a move that hasn't finished, or nothing.
const readMove = ( id: string ) => fs.readFile( getMovePath( id ), 'utf8' ).catch( () => '' );

async function getSiteName( site: string ) {
	const { provider, identifier } = parseRemoteSite( site );
	const known = [
		...( await getRemoteSites( provider ) ),
		...( await getSavedRemoteSites( provider ) ),
	];
	return known.find( ( { id } ) => String( id ) === String( identifier ) )?.name ?? site;
}

async function describeUnfinishedMove( site: string ) {
	return sprintf(
		/* translators: %s: the name of a live site. */
		__( 'This bot is already partly on %s. Move it there to finish.' ),
		await getSiteName( site )
	);
}

// Its automations stop with a bot that leaves the home.
async function removeFromHome(
	input: { id: string; do: 'delete' } | { id: string; do: 'moved'; version: string }
) {
	const bots = await askForBots( input );
	await fs.rm( getMovePath( input.id ), { force: true } );
	if ( ( await readAutomations() ).some( ( { bot } ) => bot === input.id ) ) {
		await changeAutomations( {} );
	}
	return bots;
}

/** Saves, pauses, resumes or deletes an automation, and resolves with those there are now. */
export async function changeAutomations( change: {
	save?: Partial< Automation >;
	pause?: { id: string; paused: boolean };
	delete?: string;
	// Pauses a bot's automations while it moves, unless they changed since that version of them.
	hold?: { id: string; version: string };
	// The bot whose held automations go on here.
	release?: string;
} ): Promise< Automation[] > {
	if ( change.pause && ! change.pause.paused ) {
		const { id } = change.pause;
		const bot = ( await readAutomations() ).find( ( item ) => item.id === id )?.bot;
		const site = bot && ( await readMove( bot ) );
		if ( site ) {
			// It may still run there.
			throw new ExpectedLoggerError( await describeUnfinishedMove( site ) );
		}
	}
	await ensureOrganizationHome( new Logger() );
	return withLock( 'bots.lock', async () =>
		saveAutomations( await askHome( { ...change, do: 'automations' } ) )
	);
}

/** The automations of one bot, which can change no other's. A new one writes in this chat. */
export function getBotAutomations( bot: string, chat: string ): Automations {
	const find = async ( id: string ) => {
		const found = ( await readAutomations() ).find( ( item ) => item.id === id );
		if ( found?.bot !== bot ) {
			throw new Error( `You have no automation ${ id }.` );
		}
		return found;
	};
	return {
		list: async () => ( await readAutomations() ).filter( ( item ) => item.bot === bot ),
		sources: async () => {
			await ensureOrganizationHome( new Logger() );
			return z
				.array( z.looseObject( { type: z.string() } ) )
				.parse( await askHome( { sources: true, do: 'automations' } ) );
		},
		preview: async ( schedule, source ) => {
			await ensureOrganizationHome( new Logger() );
			return z
				.object( {
					next: z.array( z.number() ),
					reads: z.string().optional(),
					details: z.array( z.string() ).optional(),
				} )
				.parse( await askHome( { preview: schedule, source, do: 'automations' } ) );
		},
		save: async ( id, change ) => {
			if ( id ) await find( id );
			await changeAutomations( {
				save: { ...change, ...( id ? { id } : { bot, chat } ) },
			} );
		},
		pause: async ( id, paused ) => {
			await find( id );
			await changeAutomations( { pause: { id, paused } } );
		},
		delete: async ( id ) => {
			await find( id );
			await changeAutomations( { delete: id } );
		},
	};
}

const exportSchema = z.object( {
	bundle: z.looseObject( {
		agent: z.looseObject( {
			agent_config: z
				.looseObject( { tool_policy: z.unknown().optional() } )
				// PHP writes an empty one as a list.
				.or( z.tuple( [] ).transform( () => ( { tool_policy: undefined } ) ) ),
		} ),
	} ),
	running: z.array( z.string() ),
	paused: z.array( z.string() ),
	once: z.record( z.string(), z.number() ),
	version: z.string(),
} );

/** Moves a bot to a live site. It answers here until it has said hello there. */
export async function moveHomeBot( id: string, site: string ): Promise< OrganizationBot[] > {
	const { provider, identifier } = parseRemoteSite( site );
	if ( ! identifier ) {
		throw new Error( `Not a live site: ${ site }` );
	}
	const record = getMovePath( id );
	const started = await readMove( id );
	if ( started && started !== site ) {
		throw new ExpectedLoggerError( await describeUnfinishedMove( started ) );
	}
	// A home set up before automations could move is updated first.
	await ensureOrganizationHome( new Logger() );
	// The version of its automations that goes, and whether they're paused here for it.
	let version = '';
	let hasRunning = false;
	let held = false;
	try {
		await addBotToSite(
			getProviderServices( provider ),
			identifier,
			{
				id,
				arriving: started === site,
				setArriving: ( arriving ) =>
					arriving ? replaceFile( record, site ) : fs.rm( record, { force: true } ),
				export: async () => {
					const exported = exportSchema.parse( await askHome( { id, do: 'export' } ) );
					version = exported.version;
					hasRunning = exported.running.length > 0;
					const { agent } = exported.bundle;
					// The live site knows the tools it was given by other names.
					const tool_policy = getLiveSiteToolPolicy( agent.agent_config.tool_policy );
					const bundle = tool_policy
						? {
								...exported.bundle,
								agent: { ...agent, agent_config: { ...agent.agent_config, tool_policy } },
						  }
						: exported.bundle;
					return { ...exported, bundle };
				},
				holdAutomations: async () => {
					held = hasRunning;
					await changeAutomations( { hold: { id, version } } );
				},
				releaseAutomations: async () => {
					await changeAutomations( { release: id } );
					held = false;
				},
			},
			APP_CLIENT
		);
		return await removeFromHome( { id, do: 'moved', version } );
	} catch ( error ) {
		if ( ! held ) throw error;
		throw new PlainLoggerError(
			sprintf(
				/* translators: %s: the name of a live site. */
				__(
					'The move to %s didn’t finish, so this bot’s automations are paused here. Move it there again to finish.'
				),
				await getSiteName( site )
			),
			error
		);
	}
}

/** Changes a section of one of a bot's own files, or of what all bots know about the user. */
export async function saveHomeBotMemory( id: string, change: MemoryChange ): Promise< void > {
	// A home set up before bots could do this is updated first.
	await ensureOrganizationHome( new Logger() );
	await askForBots( { ...change, id, do: 'memory' } );
}

export async function saveHomeBotSkill( id: string, skill: BotSkill ): Promise< void > {
	await ensureOrganizationHome( new Logger() );
	await askForBots( { id, skill, do: 'save-skill' } );
}

/** Makes charts on the home, as the Data Machine there describes them. */
export async function getHomeChartMaker(): Promise< ChartMaker > {
	const read = async () =>
		( await readOrganizationBots() ).find( ( { id } ) => id === STUDIO_BOT.id )?.chart;
	return {
		described: await read(),
		describe: async () => {
			assertMultiplayerEnabled();
			await ensureOrganizationHome( new Logger() );
			const chart = await read();
			if ( ! chart ) throw new Error( 'This Data Machine doesn’t make charts.' );
			return chart;
		},
		render: renderHomeChart,
	};
}

async function renderHomeChart( chart: Record< string, unknown > ): Promise< Uint8Array > {
	assertMultiplayerEnabled();
	await ensureOrganizationHome( new Logger() );
	const { file_paths: files } = z
		.object( { file_paths: z.array( z.string() ) } )
		.parse( await askHome( { do: 'render-chart', chart: { ...chart, output: 'private' } } ) );
	try {
		if ( files.length !== 1 ) throw new Error( 'Chart rendering did not return one image.' );
		return await fs.readFile( files[ 0 ] );
	} finally {
		await Promise.all( files.map( ( file ) => fs.rm( file, { force: true } ) ) );
	}
}

const knowledgeEntry = knowledgePageSummarySchema.extend( {
	inside: z.string().optional(),
	excerpt: z.string().optional(),
} );
const botKnowledgeSchema = z.object( {
	pages: z.array( knowledgeEntry ).optional(),
	more: z.boolean().optional(),
	id: z.number().optional(),
	title: z.string().optional(),
	inside: z.string().optional(),
	children: z.array( knowledgePageSummarySchema ).optional(),
	content: z.string().optional(),
	changed: z.string().optional(),
	changedBy: z.string().optional(),
} );

export function getHomeKnowledge( { id, name }: { id: string; name: string } ): Knowledge {
	const ask = async ( input: object ) => {
		assertMultiplayerEnabled();
		await ensureOrganizationHome( new Logger() );
		return checkKnowledgeRefusal( await askHome( { ...input, id, name, do: 'knowledge' } ) );
	};
	return {
		read: async ( input ) => {
			assertMultiplayerEnabled();
			if ( ! ( await isOrganizationListed() ) ) {
				if ( input.page ) throw new ExpectedLoggerError( __( 'This page was deleted.' ) );
				return { pages: [] };
			}
			return botKnowledgeSchema.parse(
				await ask( { ...input, action: input.page ? 'read' : 'list' } )
			);
		},
		save: async ( change ) =>
			z.object( { id: z.number(), title: z.string() } ).parse(
				await ask( {
					...change,
					action: change.page ? 'save' : 'add',
				} )
			),
	};
}

function checkKnowledgeRefusal( result: unknown ) {
	const refusal = z.object( { refused: z.string() } ).safeParse( result );
	if ( ! refusal.success ) return result;
	const reasons: Record< string, string > = {
		changed: __(
			'This page changed while you were editing it. Copy your edits, then reopen the page to see the latest version.'
		),
		gone: __( 'This page was deleted.' ),
		taken: __(
			'There’s already a page with that title in this place. Choose another title or place.'
		),
		'place-gone': __( 'The place you picked is no longer available.' ),
		cycle: __( 'A page can’t move into itself or a page inside it.' ),
		choose: __( 'Choose whether to keep or delete the pages inside.' ),
		'keep-taken': __(
			'Can’t keep the pages inside because a page with the same title is already there. Rename one of those pages first.'
		),
		blank: __( 'Write some text to add a page.' ),
		title: __( 'Enter a title for the page.' ),
		match: __( 'The text to replace must appear exactly once on the page.' ),
	};
	throw new ExpectedLoggerError(
		reasons[ refusal.data.refused ] ?? __( 'Couldn’t change the page.' )
	);
}

export async function runHomeKnowledgeRequest(
	request: KnowledgeRequest,
	logger: Logger< string >
) {
	assertMultiplayerEnabled();
	if ( request.action !== 'add' && ! ( await isOrganizationListed() ) ) {
		if ( request.action === 'list' ) return { pages: [] };
		throw new ExpectedLoggerError( __( 'This page was deleted.' ) );
	}
	await ensureOrganizationHome( logger );
	return knowledgeResultSchema.parse(
		checkKnowledgeRefusal( await askHome( { ...request, do: 'knowledge' } ) )
	);
}

const homeTurnSchema = z.object( {
	agent: z.string(),
	runId: z.string(),
	claimToken: z.string(),
	// The bot decides whether to answer, by its rule when it has one.
	judge: z.boolean().optional(),
	rule: z.string().optional(),
	// What the bot is asked, which for an automation includes what its earlier steps found.
	message: z.string().optional(),
} );

/** A reply the home asked for. Only the holder of its claim can end it. */
export type HomeTurn = z.infer< typeof homeTurnSchema >;

export interface EndedHomeTurn {
	turn: HomeTurn;
	status: 'completed' | 'failed' | 'cancelled';
	reply?: string;
	mentions?: string[];
}

const nextTurnSchema = z.object( {
	chat: z.string(),
	turn: homeTurnSchema.nullable(),
	// Whether Studio's agent answers when no bot does.
	studioFallback: z.boolean(),
	// For an automation: whether it was due, whether what it reads couldn't be reached, and whether it's
	// paused now because it keeps failing, or because its only run did.
	due: z.boolean().optional(),
	unread: z.boolean().optional(),
	paused: z.boolean().optional(),
	automations: z.unknown().optional(),
} );

/** Gets the home ready for a chat's turns. */
export async function prepareHome(): Promise< void > {
	try {
		await ensureOrganizationHome( new Logger() );
	} catch ( error ) {
		// The bots of a home that can't be updated now still answer.
		if ( ! ( await isOrganizationListed() ) ) {
			throw error;
		}
	}
}

export async function changeHomeChannel(
	change: OrganizationChannelChange,
	logger: Logger< string >
) {
	assertMultiplayerEnabled();
	const input = organizationChannelChangeSchema.parse( change );
	await ensureOrganizationHome( logger );
	if ( input.action !== 'delete' ) {
		return withLock( 'chat.lock', async () =>
			saveOrganizationChannels( await askHome( { ...input, do: 'channel' } ) )
		);
	}
	const remove = async () => {
		const channel = ( await readOrganizationChannels() ).find( ( row ) => row.id === input.id );
		const chats = ( await listAiSessions( getSessionsDirectory() ) ).filter(
			( session ) => session.channelId === input.id
		);
		const changed = await askHome( {
			...input,
			do: 'channel',
			chats: chats.map( ( { id } ) => id ),
		} );
		if ( chats.length ) {
			await updateConfig( ( { sessions } ) => {
				for ( const { id, isChannelMain } of chats ) {
					sessions[ id ] = {
						...sessions[ id ],
						archived: true,
						...( isChannelMain && channel && { title: channel.name } ),
					};
				}
			} );
		}
		await saveAutomations( z.object( { automations: z.unknown() } ).parse( changed ).automations );
		// Last, so the channel stays listed to try again if anything before this fails.
		return saveOrganizationChannels( changed );
	};
	// The bots' lock first, as when an automation runs.
	return withLock( 'bots.lock', () => withLock( 'chat.lock', remove ) );
}

async function assertChannelAvailable( id?: string ) {
	if ( id && ! ( await readOrganizationChannels() ).some( ( channel ) => channel.id === id ) ) {
		throw new Error( __( 'That channel is no longer available.' ) );
	}
}

export async function getHomeChatMembers(
	input: ChatMembersInput & {
		chat?: string;
		channelId?: string;
		// Whether changes are for the whole channel, and not one of its threads.
		channelScope?: boolean;
		siteBots: LocalSiteBot[];
	}
): Promise< ChatMemberPolicies > {
	assertMultiplayerEnabled();
	const siteBots = input.siteBots.map( ( { id, policy } ) => ( { id, policy } ) );
	if ( input.changes ) {
		await ensureOrganizationHome( new Logger() );
	} else if ( ! ( await isHomeReady() ) ) {
		const bots = await readOrganizationBots();
		if ( ! bots.length ) bots.push( { ...STUDIO_BOT, files: [] } );
		return chatMemberPoliciesSchema.parse(
			Object.fromEntries( [
				...bots
					.filter( ( bot ) => isBotOnSite( bot, input.site ) )
					.map( ( { id, answers, rule, responsePolicy } ) => [
						id,
						{
							policy: {
								respond:
									input.channelId && id === STUDIO_BOT.id
										? 'fallback'
										: answers === 'rule'
										? 'always'
										: answers ?? ( id === STUDIO_BOT.id ? 'always' : 'mention' ),
								criteria: rule,
								...responsePolicy,
							},
							overrides: {},
						},
					] ),
				...siteBots.map( ( { id, policy } ) => [
					id,
					{ policy: { respond: 'mention', ...policy }, overrides: {} },
				] ),
			] )
		);
	}
	const run = async () => {
		await assertChannelAvailable( input.channelId );
		return chatMemberPoliciesSchema.parse( await askHome( { ...input, siteBots, do: 'members' } ) );
	};
	return input.changes || input.channelId ? withLock( 'chat.lock', run ) : run();
}

/**
 * Ends a turn, sends a message, or both, and resolves with the chat and whose turn is next. With an
 * automation, it runs that if it's due, or counts how its turn ended.
 */
export async function takeHomeTurn( input: {
	chat?: string;
	session?: string;
	channelId?: string;
	origin?: import('@studio/agent/protocol/sessions/types').ThreadOrigin;
	ended?: EndedHomeTurn;
	message?: string;
	client?: AgentClient;
	automation?: string;
	mentions?: ReturnType< typeof getMentions >;
	// The site the chat is on, which decides the bots in it.
	site?: string;
	// The bots of that site, which only this chat has.
	siteBots?: { id: string; name: string; policy: Record< string, unknown > }[];
} ): Promise< z.infer< typeof nextTurnSchema > > {
	const { client, ...turn } = input;
	const ask = () =>
		withLock( 'chat.lock', async () => {
			await assertChannelAvailable( input.channelId );
			return nextTurnSchema.parse(
				await askHome( {
					...turn,
					do: 'turn',
					client_context: client && { client_name: client.name, client_label: client.label },
					mentions: input.mentions ?? [],
					originMentions: input.origin && getMentions( input.origin.text ),
					siteBots:
						input.siteBots?.map( ( { id, name, policy } ) => ( { id, name, policy } ) ) ?? [],
					ended: input.ended && { ...input.ended, mentions: input.ended.mentions ?? [] },
				} )
			);
		} );
	if ( ! input.automation ) {
		return ask();
	}
	// One at a time, so two apps never both run what's due.
	return withLock( 'bots.lock', async () => {
		const next = await ask();
		await saveAutomations( next.automations );
		return next;
	} );
}

/** One of the bots, with its files as they are now. */
export async function readBotFiles(
	bot: Pick< OrganizationBot, 'name' | 'files' >
): Promise< SiteBot > {
	// A bot that lives on a site knows about the user here what the others do.
	const about = await getAboutYouPath();
	const files = await Promise.all(
		bot.files.map( async ( file ) => {
			const isAbout = about && file.filename === 'USER.md';
			const read = () => fs.readFile( isAbout ? about : file.path, 'utf8' ).catch( () => '' );
			return {
				filename: file.filename,
				layer: file.layer,
				content: ( isAbout ? await read() : file.content ?? ( await read() ) ).trim(),
			};
		} )
	);
	return {
		name: bot.name,
		files: files.filter( ( { content } ) => content ),
	};
}
