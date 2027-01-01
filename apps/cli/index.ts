import path from 'node:path';
import { suppressPunycodeWarning } from '@studio/common/lib/suppress-punycode-warning';
import { ownKeptSshConnections } from '@studio/providers/ssh-owner';
import { __, sprintf } from '@wordpress/i18n';
import yargs from 'yargs';
import { registerCommand as registerExportStaticCommand } from 'cli/commands/export-static.command';
import { registerCommand as registerExportCommand } from 'cli/commands/export.command';
import { registerCommand as registerImportCommand } from 'cli/commands/import.command';
import { registerCommand as registerMcpCommand } from 'cli/commands/mcp.command';
import { registerCommand as registerPullCommand } from 'cli/commands/pull.command';
import { registerCommand as registerPushCommand } from 'cli/commands/push.command';
import { registerCommand as registerSiteCopyCommand } from 'cli/commands/site/copy.command';
import { registerCommand as registerSiteCreateCommand } from 'cli/commands/site/create.command';
import { registerCommand as registerSiteDeleteCommand } from 'cli/commands/site/delete.command';
import { registerCommand as registerSiteListCommand } from 'cli/commands/site/list.command';
import { registerCommand as registerSiteStartCommand } from 'cli/commands/site/start.command';
import { registerCommand as registerSiteStatusCommand } from 'cli/commands/site/status.command';
import { registerCommand as registerSiteStopCommand } from 'cli/commands/site/stop.command';
import { registerCommand as registerTelemetryCommand } from 'cli/commands/telemetry.command';
import { registerCommand as registerUiCommand } from 'cli/commands/ui.command';
import { registerCommand as registerUninstallCommand } from 'cli/commands/uninstall.command';
import { registerCommand as registerUpdateCommand } from 'cli/commands/update.command';
import { recordLaunchStats } from 'cli/lib/bump-stat';
import { prepareConfig } from 'cli/lib/config-startup';
import { getWpCliPharPath } from 'cli/lib/dependency-management/paths';
import { setupServerFiles } from 'cli/lib/dependency-management/setup';
import { loadTranslations } from 'cli/lib/i18n';
import { keepStdoutForMcp } from 'cli/lib/mcp-stdout';
import { setupTosNotice } from 'cli/lib/tos-notice';
import { getCliInstallKind, setupUpdateNotifier } from 'cli/lib/update-notifier';
import { setupUsageNotice } from 'cli/lib/usage-notice';
import { untildify } from 'cli/lib/utils';
import { StudioArgv } from 'cli/types';

const version = __STUDIO_CLI_VERSION__;

keepStdoutForMcp( process.argv.slice( 2 ) );
suppressPunycodeWarning();
// The WP-CLI the SSH sites provider runs on the servers it reaches.
process.env.STUDIO_WP_CLI_PHAR = getWpCliPharPath();

export async function main() {
	ownKeptSshConnections();
	const yargsLocale = await loadTranslations();

	const configError = await prepareConfig( version );
	if ( configError ) {
		console.error( configError );
		process.exit( 1 );
	}

	if ( getCliInstallKind() === 'standalone' ) {
		const { setupStandaloneAutoUpdates } = await import( 'cli/lib/standalone-updates' );
		await setupStandaloneAutoUpdates();
	}
	await setupUpdateNotifier( version );
	await setupTosNotice();
	await setupUsageNotice();

	let showHelpOnFail = true;
	const studioArgv: StudioArgv = yargs( process.argv.slice( 2 ) )
		.scriptName( 'studio' )
		.usage( __( 'WordPress Studio CLI' ) )
		.locale( yargsLocale )
		.version( version )
		.alias( 'v', 'version' )
		.alias( 'h', 'help' )
		.fail( ( message, error, parser ) => {
			if ( showHelpOnFail ) {
				parser.showHelp( 'error' );
				console.error();
			}
			if ( ! message && error ) {
				// A rejected command must reach the bootstrap's crash handler before exiting.
				throw error;
			}
			console.error( message );
			process.exit( 1 );
		} )
		.wrap( Math.min( 90, yargs().terminalWidth() ?? 90 ) )
		.option( 'avoid-telemetry', {
			type: 'boolean',
			hidden: true,
		} )
		.option( 'path', {
			type: 'string',
			alias: 'p',
			normalize: true,
			default: process.cwd(),
			defaultDescription: __( 'Current directory' ),
			description: __( 'Path to the WordPress files' ),
			coerce: ( value ) => {
				return path.resolve( untildify( value ) );
			},
		} )
		.middleware( async ( argv ) => {
			const { runStartupTasks } = await import( '@studio/common/lib/startup-tasks' );
			const { installBundledDefaultPhp } = await import( 'cli/lib/install-bundled-default-php' );
			const { removeUnusedPhpBuilds } = await import( 'cli/lib/dependency-management/php-binary' );
			const { moveAiSessionsToStudioDir } = await import(
				'@studio/agent/node/sessions/root-migration'
			);
			await runStartupTasks( [
				installBundledDefaultPhp,
				removeUnusedPhpBuilds,
				moveAiSessionsToStudioDir,
			] );
			if ( argv._[ 0 ] === 'ui' ) {
				const { initializeTour } = await import( '@studio/common/lib/user-settings/tour' );
				await initializeTour();
			}
		} )
		.middleware( async ( argv ) => {
			if ( __ENABLE_CLI_TELEMETRY__ && ! argv.avoidTelemetry ) {
				await recordLaunchStats();
			}
		} )
		.middleware( async ( argv ) => {
			// The events relay runs as long as the app and never reads WordPress files, so unpacking them
			// there would only leave that process holding the memory it used.
			if ( argv._[ 0 ] !== '_events' ) {
				await setupServerFiles();
			}
		} )
		.command( 'auth', __( 'Manage authentication' ), async ( authYargs ) => {
			const [
				{ registerCommand: registerAuthLoginCommand },
				{ registerCommand: registerAuthLogoutCommand },
				{ registerCommand: registerAuthStatusCommand },
			] = await Promise.all( [
				import( 'cli/commands/auth/login' ),
				import( 'cli/commands/auth/logout' ),
				import( 'cli/commands/auth/status' ),
			] );

			registerAuthLoginCommand( authYargs );
			registerAuthLogoutCommand( authYargs );
			registerAuthStatusCommand( authYargs );
			authYargs.version( false ).demandCommand( 1, __( 'You must provide a valid auth command' ) );
		} );

	const studioCodeCommandBuilder = async ( aiYargs: StudioArgv ) => {
		const [
			{ registerCommand: registerAiCommand },
			{ registerCommand: registerAiConnectCommand },
			{ registerCommand: registerAiSignInPreviewCommand },
			{
				registerCommand: registerAiOrganizationCommand,
				registerAutomationCommand: registerAiAutomationCommand,
				registerBotCommand: registerAiBotCommand,
				registerKnowledgeCommand: registerAiKnowledgeCommand,
				registerMembersCommand: registerAiMembersCommand,
				registerChannelCommand: registerAiChannelCommand,
				registerStopCommand: registerAiOrganizationStopCommand,
			},
			{ setSshAgentHost },
			{ sshAgentHost },
		] = await Promise.all( [
			import( 'cli/commands/ai' ),
			import( 'cli/commands/ai/connect' ),
			import( 'cli/commands/ai/sign-in-preview' ),
			import( 'cli/commands/ai/organization' ),
			import( '@studio/providers/services' ),
			import( '@studio/common/lib/ssh-agent-host' ),
		] );
		setSshAgentHost( sshAgentHost );
		registerAiCommand( aiYargs );
		registerAiConnectCommand( aiYargs );
		registerAiSignInPreviewCommand( aiYargs );
		registerAiOrganizationCommand( aiYargs );
		registerAiAutomationCommand( aiYargs );
		registerAiBotCommand( aiYargs );
		registerAiKnowledgeCommand( aiYargs );
		registerAiMembersCommand( aiYargs );
		registerAiChannelCommand( aiYargs );
		registerAiOrganizationStopCommand( aiYargs );
		aiYargs.command(
			'sessions',
			__( 'List, resume, and delete code sessions' ),
			async ( sessionsYargs ) => {
				const [
					{ registerCommand: registerAiSessionsDeleteCommand },
					{ registerCommand: registerAiSessionsListCommand },
					{ registerCommand: registerAiSessionsResumeCommand },
				] = await Promise.all( [
					import( 'cli/commands/ai/sessions/delete' ),
					import( 'cli/commands/ai/sessions/list' ),
					import( 'cli/commands/ai/sessions/resume' ),
				] );

				sessionsYargs.option( 'path', {
					hidden: true,
				} );
				registerAiSessionsDeleteCommand( sessionsYargs );
				registerAiSessionsListCommand( sessionsYargs );
				registerAiSessionsResumeCommand( sessionsYargs );
				sessionsYargs.command( {
					command: '_undo-image <sessionId> <changeId>',
					describe: false,
					builder: ( args ) =>
						args
							.positional( 'sessionId', { type: 'string', demandOption: true } )
							.positional( 'changeId', { type: 'string', demandOption: true } ),
					handler: async ( { sessionId, changeId } ) => {
						const { undoSessionImage } = await import( 'cli/commands/ai/sessions/undo-image' );
						const { Logger } = await import( 'cli/logger' );
						const result = await undoSessionImage( sessionId, changeId );
						new Logger< string >().reportResult( { restored: result } );
					},
				} );
				sessionsYargs
					.version( false )
					.demandCommand( 1, __( 'You must provide a valid code sessions command' ) );
			}
		);
		aiYargs
			.example( [
				[ 'studio code', __( 'Start an interactive chat with the AI agent' ) ],
				[
					'studio code "Create a portfolio site"',
					__( 'Start the agent with an initial message' ),
				],
				[
					'studio code --json "Add a contact page"',
					__( 'Run a single headless turn, printing NDJSON events' ),
				],
				[ 'studio code sessions list', __( 'List previous code sessions' ) ],
				[ 'studio code sessions resume latest', __( 'Resume the most recent session' ) ],
			] )
			.epilogue(
				[
					__(
						'Studio Code is an AI agent that builds WordPress sites: it creates and manages local and remote sites, builds themes, writes code, generates content, and publishes to WordPress.com.'
					),
					'',
					sprintf(
						/* translators: %s: Studio Code support documentation URL */
						__( 'Learn more: %s' ),
						'https://wordpress.studio/docs/studio-code/'
					),
				].join( '\n' )
			)
			.version( false );
	};
	studioArgv.command(
		'code',
		__( 'AI agent for building and managing WordPress sites' ),
		studioCodeCommandBuilder
	);
	studioArgv.command( 'ai', false, studioCodeCommandBuilder );

	// Site management verbs are exposed at the top level (e.g. `studio create`,
	// `studio start`, `studio list`). These used to live under the `site` group,
	// which is kept hidden below for backward compatibility.
	registerSiteCreateCommand( studioArgv );
	registerSiteCopyCommand( studioArgv );
	registerSiteListCommand( studioArgv );
	registerSiteStartCommand( studioArgv );
	registerSiteStopCommand( studioArgv );
	registerSiteDeleteCommand( studioArgv );
	registerSiteStatusCommand( studioArgv );

	const checkpointCommandBuilder = async ( checkpointYargs: StudioArgv ) => {
		const [
			{ registerCommand: registerCheckpointCreateCommand },
			{ registerCommand: registerCheckpointListCommand },
			{ registerCommand: registerCheckpointRestoreCommand },
			{ registerCommand: registerCheckpointDeleteCommand },
		] = await Promise.all( [
			import( 'cli/commands/checkpoint/create' ),
			import( 'cli/commands/checkpoint/list' ),
			import( 'cli/commands/checkpoint/restore' ),
			import( 'cli/commands/checkpoint/delete' ),
		] );

		registerCheckpointCreateCommand( checkpointYargs );
		registerCheckpointListCommand( checkpointYargs );
		registerCheckpointRestoreCommand( checkpointYargs );
		registerCheckpointDeleteCommand( checkpointYargs );
		checkpointYargs
			.version( false )
			.demandCommand( 1, __( 'You must provide a valid checkpoint command' ) );
	};
	studioArgv.command(
		'checkpoint',
		__( 'Save and restore checkpoints of a site’s files and database' ),
		checkpointCommandBuilder
	);

	studioArgv.command(
		'email',
		__( 'Read the email a site sent, which WordPress Studio saves instead of delivering' ),
		async ( emailYargs ) => {
			const [
				{ registerCommand: registerEmailListCommand },
				{ registerCommand: registerEmailShowCommand },
			] = await Promise.all( [
				import( 'cli/commands/email/list' ),
				import( 'cli/commands/email/show' ),
			] );
			registerEmailListCommand( emailYargs );
			registerEmailShowCommand( emailYargs );
			emailYargs
				.version( false )
				.demandCommand( 1, __( 'You must provide a valid email command' ) );
		}
	);

	studioArgv.command( {
		command: '_publish-status <remoteSiteId>',
		describe: false,
		builder: async ( yargs ) => {
			const { SITES_PROVIDER_IDS } = await import( '@studio/providers/registry' );
			return yargs
				.positional( 'remoteSiteId', { type: 'string', demandOption: true } )
				.option( 'preview', { type: 'boolean' } )
				.option( 'provider', {
					type: 'string',
					choices: SITES_PROVIDER_IDS,
					default: 'wpcom' as const,
				} );
		},
		handler: async ( argv ) => {
			const { getDestinationStatus } = await import( 'cli/commands/publish-status' );
			const { Logger } = await import( 'cli/logger' );
			if ( ! argv.remoteSiteId ) throw new Error( 'Invalid remote site ID' );
			const result = await getDestinationStatus(
				argv.preview
					? { host: argv.remoteSiteId }
					: { siteFolder: argv.path, remoteSiteId: argv.remoteSiteId, provider: argv.provider }
			);
			new Logger< string >().reportResult( result );
			console.log( JSON.stringify( result ) );
		},
	} );
	registerPushCommand( studioArgv );
	registerPullCommand( studioArgv );

	registerImportCommand( studioArgv );
	registerExportCommand( studioArgv );
	registerExportStaticCommand( studioArgv );

	registerUiCommand( studioArgv );
	registerUninstallCommand( studioArgv );
	registerUpdateCommand( studioArgv );
	registerTelemetryCommand( studioArgv );

	studioArgv.command( 'preview', __( 'Manage preview sites' ), async ( previewYargs ) => {
		const [
			{ registerCommand: registerPreviewCreateCommand },
			{ registerCommand: registerPreviewListCommand },
			{ registerCommand: registerPreviewDeleteCommand },
			{ registerCommand: registerPreviewUpdateCommand },
			{ registerCommand: registerPreviewSetCommand },
			{ registerCommand: registerPreviewStatusCommand },
			{ registerCommand: registerPreviewLaunchCommand },
		] = await Promise.all( [
			import( 'cli/commands/preview/create' ),
			import( 'cli/commands/preview/list' ),
			import( 'cli/commands/preview/delete' ),
			import( 'cli/commands/preview/update' ),
			import( 'cli/commands/preview/set' ),
			import( 'cli/commands/preview/status' ),
			import( 'cli/commands/preview/launch' ),
		] );

		registerPreviewCreateCommand( previewYargs );
		registerPreviewListCommand( previewYargs );
		registerPreviewDeleteCommand( previewYargs );
		registerPreviewUpdateCommand( previewYargs );
		registerPreviewSetCommand( previewYargs );
		registerPreviewStatusCommand( previewYargs );
		registerPreviewLaunchCommand( previewYargs );
		previewYargs.version( false ).demandCommand( 1, __( 'You must provide a valid command' ) );
	} );

	studioArgv.command(
		'domain',
		__( 'Find, buy and manage domains on WordPress.com' ),
		async ( domainYargs ) => {
			const commands = await Promise.all( [
				import( 'cli/commands/domain/search' ),
				import( 'cli/commands/domain/check' ),
				import( 'cli/commands/domain/list' ),
				import( 'cli/commands/domain/add' ),
				import( 'cli/commands/domain/primary' ),
				import( 'cli/commands/domain/dns' ),
				import( 'cli/commands/domain/nameservers' ),
			] );
			for ( const { registerCommand } of commands ) {
				registerCommand( domainYargs );
			}
			domainYargs
				.version( false )
				.demandCommand( 1, __( 'You must provide a valid domain command' ) )
				.epilogue(
					__(
						'These are domains on WordPress.com. For a local site’s address, such as mysite.local, use `studio config set --domain`.'
					)
				);
		}
	);

	// Per-site configuration lives under `config` (e.g. `studio config get php`,
	// `studio config set --php 8.3`).
	studioArgv.command( 'config', __( 'Manage site configuration' ), async ( configYargs ) => {
		const [
			{ registerCommand: registerConfigGetCommand },
			{ registerCommand: registerConfigSetCommand },
		] = await Promise.all( [
			import( 'cli/commands/config/get' ),
			import( 'cli/commands/config/set' ),
		] );

		registerConfigGetCommand( configYargs );
		registerConfigSetCommand( configYargs );
		configYargs
			.version( false )
			.demandCommand( 1, __( 'You must provide a valid config command' ) );
	} );

	studioArgv.command( {
		command: 'wp',
		describe: __( 'WP-CLI' ),
		builder: ( wpYargs ) => {
			showHelpOnFail = false;
			return wpYargs.help( false ).strict( false ).version( false );
		},
		handler: async ( argv ) => {
			const { commandHandler: wpCliCommandHandler } = await import( 'cli/commands/wp' );

			return wpCliCommandHandler( argv );
		},
	} );

	studioArgv.command( 'blueprint', __( 'Browse and use blueprints' ), async ( blueprintYargs ) => {
		const [
			{ registerCommand: registerBlueprintListCommand },
			{ registerCommand: registerBlueprintUseCommand },
			{ registerCommand: registerBlueprintPrefetchCommand },
		] = await Promise.all( [
			import( 'cli/commands/blueprint/list' ),
			import( 'cli/commands/blueprint/use' ),
			import( 'cli/commands/blueprint/prefetch' ),
		] );

		registerBlueprintListCommand( blueprintYargs );
		registerBlueprintUseCommand( blueprintYargs );
		registerBlueprintPrefetchCommand( blueprintYargs );
		blueprintYargs
			.version( false )
			.demandCommand( 1, __( 'You must provide a valid blueprint command' ) );
	} );

	registerMcpCommand( studioArgv );

	studioArgv
		// Deprecated `site` group, kept hidden for backward compatibility. Every
		// subcommand is now available at the top level, and `site set` lives under
		// `config set`.
		.command( 'site', false, async ( sitesYargs ) => {
			const { registerCommand: registerSiteSetCommand } = await import( 'cli/commands/config/set' );

			registerSiteStatusCommand( sitesYargs );
			registerSiteCreateCommand( sitesYargs );
			registerSiteCopyCommand( sitesYargs );
			registerSiteListCommand( sitesYargs );
			registerSiteStartCommand( sitesYargs );
			registerSiteStopCommand( sitesYargs );
			registerSiteDeleteCommand( sitesYargs );
			registerSiteSetCommand( sitesYargs );

			sitesYargs.version( false ).demandCommand( 1, __( 'You must provide a valid command' ) );
		} )
		.command( {
			command: '_events',
			describe: false, // Hidden command
			builder: ( yargs ) =>
				yargs.option( 'listener', {
					type: 'string',
					choices: [ 'desktop', 'ui', 'mcp' ] as const,
					default: 'desktop' as const,
					hidden: true,
				} ),
			handler: async ( argv ) => {
				const { commandHandler: eventsCommandHandler } = await import( 'cli/commands/_events' );

				return eventsCommandHandler( argv.listener );
			},
		} )
		.command( {
			command: '_prepare-spare-wordpress',
			describe: false, // Hidden command
			handler: async () => {
				const { commandHandler } = await import( 'cli/commands/_prepare-spare-wordpress' );

				return commandHandler();
			},
		} )
		.demandCommand( 1, __( 'You must provide a valid command' ) )
		.strict();

	await studioArgv.argv;

	// Tell the host that started this command it has finished, so it needn't wait for the
	// process to exit after best-effort telemetry requests complete.
	if ( process.connected && ! process.exitCode ) {
		process.send?.( { action: 'done' } );
	}
}
