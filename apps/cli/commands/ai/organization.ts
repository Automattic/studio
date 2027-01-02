import { readFile } from 'node:fs/promises';
import { isStudioCustomEntryOfType } from '@studio/agent/protocol/sessions/entry-types';
import { loadHydratedAiSession } from '@studio/agent/node/sessions/manage';
import { getSessionSiteAgent } from '@studio/agent/protocol/sessions/active-site';
import { getSessionsDirectory } from '@studio/common/lib/well-known-paths';
import { isBotToolAccess } from '@studio/common/sites/bot-tools';
import { readSiteBots } from '@studio/common/sites/site-agents';
import { readSite } from '@studio/common/sites/site-path';
import { STUDIO_BOT } from '@studio/common/sites/bots';
import {
	automationChangeSchema,
	botChangeSchema,
	chatMembersInputSchema,
	isOrganizationListed,
	readOrganizationBots,
} from '@studio/common/sites/organization-bots';
import { organizationChannelChangeSchema } from '@studio/common/sites/organization-channels';
import { knowledgeRequestSchema } from '@studio/common/sites/knowledge';
import { RemoteSiteError } from '@studio/providers/errors';
import { __ } from '@wordpress/i18n';
import { disconnectFromDaemon } from 'cli/lib/daemon-client';
import {
	changeAutomations,
	changeHomeChannel,
	deleteHomeBot,
	ensureOrganizationHome,
	findHomeChannelMain,
	getHomeChatMembers,
	listOrganizationBots,
	moveHomeBot,
	runOrganizationWpCli,
	saveHomeBot,
	stopOrganizationHome,
	runHomeKnowledgeRequest,
} from 'cli/lib/organization-home';
import { isServerRunning } from 'cli/lib/wordpress-server-manager';
import { ExpectedLoggerError, PlainLoggerError } from 'cli/lib/logger-error';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< string >();

/**
 * Updates the organization's hidden WordPress and lists its bots, or runs WP-CLI in it when given
 * arguments.
 */
export async function runCommand( wpCliArgs: string[] ): Promise< void > {
	if ( wpCliArgs.length ) {
		await ensureOrganizationHome( logger );
		process.exitCode = await runOrganizationWpCli( wpCliArgs );
		await listOrganizationBots();
		return;
	}
	// The first bot sets it up.
	if ( ! ( await isOrganizationListed() ) ) {
		logger.reportResult( [ { ...STUDIO_BOT, files: [] } ] );
		return;
	}
	await ensureOrganizationHome( logger );
	const saved = await readOrganizationBots();
	logger.reportResult( saved.length ? saved : await listOrganizationBots() );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'organization [wp-cli-args..]',
		// What the apps run to update the home after an update of their own: not for people.
		describe: false,
		builder: ( organizationYargs ) =>
			organizationYargs
				.parserConfiguration( { 'unknown-options-as-args': true } )
				.positional( 'wp-cli-args', { type: 'string', array: true } )
				.option( 'path', { hidden: true } )
				// WP-CLI prints its own.
				.help( false )
				.version( false ),
		handler: async () => {
			try {
				// As typed: yargs would read the options as Studio's. The apps add their own to every command.
				const typed = process.argv.slice( process.argv.indexOf( 'organization' ) + 1 );
				await runCommand( typed.filter( ( arg ) => arg !== '--avoid-telemetry' ) );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to list the organization’s bots' ), error )
				);
			} finally {
				await disconnectFromDaemon();
			}
		},
	} );
};

export const registerStopCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'organization-stop',
		// What the apps run when multiplayer is turned off: not for people.
		describe: false,
		builder: ( stopYargs ) => stopYargs.option( 'path', { hidden: true } ),
		handler: async () => {
			try {
				await stopOrganizationHome();
				logger.reportResult( [] );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to stop the organization’s WordPress' ), error )
				);
			} finally {
				await disconnectFromDaemon();
			}
		},
	} );
};

export async function runBotCommand(
	action: 'save' | 'delete' | 'move',
	change: {
		site?: string;
		id?: string;
		name?: string;
		job?: string;
		icon?: string;
		answers?: string;
		rule?: string;
		provider?: string;
		model?: string;
		sites?: string[];
		tools?: string | string[];
		sharedSkills?: unknown;
		ownSkillChanges?: unknown;
	}
): Promise< void > {
	await ensureOrganizationHome( logger );
	const { site = '', ...bot } = change;
	const run = {
		save: () => saveHomeBot( botChangeSchema.parse( bot ) ),
		delete: () => deleteHomeBot( bot.id ?? '' ),
		move: () => moveHomeBot( bot.id ?? '', site ),
	};
	logger.reportResult( await run[ action ]() );
}

export const registerChannelCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'organization-channel',
		describe: false,
		builder: ( args ) =>
			args
				.option( 'input', { type: 'string', demandOption: true } )
				.option( 'path', { hidden: true } ),
		handler: async ( { input } ) => {
			const change = organizationChannelChangeSchema.parse( JSON.parse( input ) );
			try {
				await runChannelCommand( change );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new PlainLoggerError(
								{
									create: __( 'WordPress Studio couldn’t save the new channel. Try again.' ),
									rename: __( 'WordPress Studio couldn’t save the new name. Try again.' ),
									delete: __( 'WordPress Studio couldn’t finish deleting the channel. Try again.' ),
								}[ change.action ],
								error
						  )
				);
			} finally {
				await disconnectFromDaemon();
			}
		},
	} );

export async function runChannelCommand( change: Parameters< typeof changeHomeChannel >[ 0 ] ) {
	logger.reportResult( await changeHomeChannel( change, logger ) );
}

export const registerMembersCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'organization-members',
		describe: false,
		builder: ( args ) =>
			args
				.option( 'input', { type: 'string', demandOption: true } )
				.option( 'path', { hidden: true } ),
		handler: async ( { input } ) => {
			try {
				const request = chatMembersInputSchema.parse( JSON.parse( input ) );
				const channelRequest = !! ( request.channel || request.general );
				const sessionId = channelRequest
					? await findHomeChannelMain( request.channel, request.site )
					: request.session;
				const session =
					sessionId && ( await loadHydratedAiSession( getSessionsDirectory(), sessionId ) );
				const home = session
					? session.entries
							.filter( ( entry ) => isStudioCustomEntryOfType( entry, 'studio.bot_turn' ) )
							.reverse()
							.find( ( entry ) => entry.data?.home?.sessionId === sessionId )?.data?.home
					: undefined;
				if ( request.changes && ! session && ! channelRequest ) {
					throw new Error( __( 'A chat is required to save changes.' ) );
				}
				const channelId = request.channel ?? ( session ? session.summary.channelId : undefined );
				const owner = session ? session.summary.ownerSiteId : request.site;
				const localOwner = owner ? await readSite( owner ) : undefined;
				const general =
					! channelId &&
					( request.general ||
						( session &&
							( ! owner ||
								localOwner ||
								( ! session.summary.isChannelMain && ! owner.includes( ':' ) ) ) &&
							( ! owner || ! getSessionSiteAgent( session.entries, owner ) ) ) )
						? true
						: undefined;
				const channelScope =
					channelRequest ||
					!! ( ( channelId || general ) && session && session.summary.isChannelMain );
				const generalSite = general ? localOwner?.id : undefined;
				if ( request.general && request.site && ! localOwner ) {
					throw new Error( __( 'This site is no longer available.' ) );
				}
				const site = channelId ? undefined : general ? generalSite : request.site;
				const mainSession =
					general && ! channelScope
						? await findHomeChannelMain( undefined, generalSite )
						: sessionId;
				const siteBots =
					site && ( await readSite( site ) ) && ( await isServerRunning( site ) )
						? await readSiteBots( site )
						: [];
				logger.reportResult(
					await getHomeChatMembers( {
						...request,
						session: sessionId,
						channelId,
						channelScope,
						general,
						generalSite,
						mainSession,
						site,
						chat: home?.chat,
						siteBots,
					} )
				);
			} catch ( error ) {
				logger.reportError( new LoggerError( __( 'Failed to load or save chat members' ), error ) );
			} finally {
				await disconnectFromDaemon();
			}
		},
	} );

export const registerAutomationCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'organization-automation <action>',
		// What the apps run to pause, resume and delete an automation: not for people.
		describe: false,
		builder: ( args ) =>
			args
				.positional( 'action', {
					choices: automationChangeSchema.shape.action.options,
					demandOption: true,
				} )
				.option( 'id', { type: 'string', demandOption: true } )
				.option( 'path', { hidden: true } ),
		handler: async ( { action, id } ) => {
			try {
				logger.reportResult(
					await changeAutomations(
						action === 'delete' ? { delete: id } : { pause: { id, paused: action === 'pause' } }
					)
				);
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new PlainLoggerError( __( 'Failed to change the automation' ), error )
				);
			} finally {
				await disconnectFromDaemon();
			}
		},
	} );

export const registerKnowledgeCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'organization-knowledge <action>',
		describe: false,
		builder: ( args ) =>
			args
				.positional( 'action', {
					choices: knowledgeRequestSchema.options.map( ( schema ) => schema.shape.action.value ),
					demandOption: true,
				} )
				.option( 'input-file', { type: 'string', demandOption: true, hidden: true } )
				.option( 'path', { hidden: true } ),
		handler: async ( { action, inputFile } ) => {
			try {
				const input = knowledgeRequestSchema.parse( {
					...JSON.parse( await readFile( inputFile, 'utf8' ) ),
					action,
				} );
				logger.reportResult( await runHomeKnowledgeRequest( input, logger ) );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new PlainLoggerError(
								{
									list: __( 'Couldn’t load pages.' ),
									read: __( 'Couldn’t open the page.' ),
									add: __( 'Couldn’t add the page.' ),
									save: __( 'Couldn’t save the page.' ),
									move: __( 'Couldn’t move the page.' ),
									delete: __( 'Couldn’t delete the page.' ),
								}[ action ],
								error
						  )
				);
			} finally {
				await disconnectFromDaemon();
			}
		},
	} );

export const registerBotCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'organization-bot <action>',
		// What the apps run to add, change, delete and move a bot: not for people.
		describe: false,
		builder: ( botYargs ) =>
			botYargs
				.positional( 'action', {
					choices: [ 'save', 'delete', 'move' ] as const,
					demandOption: true,
				} )
				.option( 'input-file', { type: 'string', hidden: true } )
				.option( 'id', { type: 'string' } )
				.option( 'name', { type: 'string' } )
				.option( 'job', { type: 'string' } )
				.option( 'icon', { type: 'string' } )
				.option( 'answers', { type: 'string' } )
				.option( 'rule', { type: 'string' } )
				.option( 'provider', { type: 'string' } )
				.option( 'model', { type: 'string' } )
				// Site ids, separated by commas.
				.option( 'sites', { type: 'string' } )
				// all, read or chat, or the tools' names, separated by commas.
				.option( 'tools', { type: 'string' } )
				// The live site a bot moves to.
				.option( 'site', { type: 'string' } )
				.option( 'path', { hidden: true } ),
		handler: async ( {
			action,
			id,
			name,
			job,
			icon,
			answers,
			rule,
			provider,
			model,
			sites,
			tools,
			site,
			inputFile,
		} ) => {
			try {
				if ( action === 'save' && inputFile ) {
					await runBotCommand(
						action,
						botChangeSchema.parse( JSON.parse( await readFile( inputFile, 'utf8' ) ) )
					);
					return;
				}
				await runBotCommand( action, {
					id,
					name,
					job,
					icon,
					answers,
					rule,
					provider,
					model,
					sites: sites?.split( ',' ),
					tools:
						tools === undefined || isBotToolAccess( tools )
							? tools
							: tools.split( ',' ).filter( Boolean ),
					site,
				} );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: error instanceof RemoteSiteError
						? new ExpectedLoggerError( error.message )
						: new PlainLoggerError(
								{
									save: __( 'Failed to save the bot' ),
									delete: __( 'Failed to delete the bot' ),
									move: __( 'It still answers here. Try again.' ),
								}[ action ],
								error
						  )
				);
			} finally {
				await disconnectFromDaemon();
			}
		},
	} );
};
