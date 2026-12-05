import path from 'path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { readConfig } from '@studio/common/lib/config/store';
import { REPORT_ISSUE_URL } from '@studio/common/lib/docs-links';
import { sendStudioFeedback } from '@studio/common/lib/feedback';
import { getRemoteSites } from '@studio/common/lib/remote-sites';
import { SITE_FILE_ACCESS_ALL_FILES } from '@studio/common/lib/site-file-access';
import { usesReprintPull } from '@studio/common/lib/sync/reprint-pull';
import { listAccountSites } from '@studio/common/sites/remote-sites';
import { getProviderSites, SITES_PROVIDER_IDS } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { __ } from '@wordpress/i18n';
import { getStudioUserAgent, resolveImageGenerator } from 'cli/ai/auth';
import { HOSTS } from 'cli/ai/hosts';
import { runCommand as runExportCommand } from 'cli/commands/export';
import { runCommand as runImportCommand } from 'cli/commands/import';
import { runCommand as runCreatePreviewCommand } from 'cli/commands/preview/create';
import {
	Mode as PreviewDeleteMode,
	runCommand as runDeletePreviewCommand,
} from 'cli/commands/preview/delete';
import { runCommand as runUpdatePreviewCommand } from 'cli/commands/preview/update';
import { runCommand as runCreateSiteCommand } from 'cli/commands/site/create';
import { runCommand as runDeleteSiteCommand } from 'cli/commands/site/delete';
import { listSites } from 'cli/commands/site/list';
import { runCommand as runStartSiteCommand } from 'cli/commands/site/start';
import { getSiteStatus } from 'cli/commands/site/status';
import { Mode as StopMode, runCommand as runStopSiteCommand } from 'cli/commands/site/stop';
import { resolveWpCliProcess } from 'cli/commands/wp';
import { findSiteByFolder, getSiteByFolder, getSiteUrl } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { resolvePhpTransformer } from 'cli/lib/import-runtime';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { runWarmEval, type WarmOutput } from 'cli/lib/warm-wp-cli';
import { STUDIO_SITES_ROOT } from 'cli/lib/site-paths';
import { getSnapshotsFromConfig } from 'cli/lib/snapshots';
import { parseSyncOptions } from 'cli/lib/sync-api';
import { recordTracksEvent } from 'cli/lib/tracks';
import { isServerRunning } from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import type { HostRemoteSite, HostSite, StudioAgentHost } from '@studio/agent/node';
import type { ConfigSite } from '@studio/common/lib/config/schema';

/**
 * The remote sites a local site is connected to, on every provider. With `fillIn`, each is filled
 * in from its provider's account when the account can be reached, which says whether it can
 * still be synced; the stored connection otherwise.
 */
export async function connectedRemoteSites(
	site: HostSite,
	fillIn: boolean
): Promise< HostRemoteSite[] > {
	const connected = await Promise.all(
		SITES_PROVIDER_IDS.map( async ( provider ) => {
			const stored = await getRemoteSites( provider, site.id );
			const account =
				fillIn && stored.length
					? await listAccountSites( getProviderServices( provider ) ).catch( () => undefined )
					: undefined;
			return (
				( account && getProviderSites( provider ).withDetails?.( stored, account ) ) ||
				stored
			).map( ( remote ) => ( { provider, site: remote } ) );
		} )
	);
	return connected.flat();
}

function toHostSite( site: ConfigSite ): HostSite {
	return {
		id: site.id,
		name: site.name,
		path: site.path,
		url: getSiteUrl( site ),
		phpVersion: site.phpVersion,
		adminPassword: site.adminPassword,
		enableDebugLog: site.enableDebugLog,
	};
}

async function findSiteByName( name: string ): Promise< ConfigSite | undefined > {
	const config = await readConfig();
	const sites = config.sites.filter( ( site ) => site.name.toLowerCase() === name.toLowerCase() );
	if ( sites.length > 1 ) {
		const paths = sites.map( ( site ) => site.path ).join( ', ' );
		throw new Error(
			`${ sites.length } sites are named "${ name }". Pass the full path of the one you mean: ${ paths }`
		);
	}
	return sites[ 0 ];
}

async function resolveSite( nameOrPath: string ): Promise< ConfigSite > {
	const siteByName = await findSiteByName( nameOrPath );
	if ( siteByName ) {
		return siteByName;
	}

	// Also try matching by the last folder segment of the site path,
	// since the agent may pass just the folder name instead of the full path.
	if ( ! path.isAbsolute( nameOrPath ) ) {
		const config = await readConfig();
		const siteByFolder = config.sites.find( ( site ) => path.basename( site.path ) === nameOrPath );
		if ( siteByFolder ) {
			return siteByFolder;
		}
	}

	return getSiteByFolder( nameOrPath );
}

async function withDaemon< T >( fn: () => Promise< T > ): Promise< T > {
	await connectToDaemon();
	try {
		return await fn();
	} finally {
		await disconnectFromDaemon();
	}
}

/**
 * WP-CLI on a site, for the agent: `wp eval <code>` after options that apply as
 * WordPress loads, on a WordPress loaded once for the site and those options
 * (runWarmEval()); anything else, or where that cannot run, in a WP-CLI
 * process of its own, run inside `around`.
 */
export async function runAgentWpCli(
	site: ConfigSite,
	args: string[],
	around: < T >( run: () => Promise< T > ) => Promise< T > = ( run ) => run()
): Promise< WarmOutput > {
	const evalAt = args.length - 2;
	if (
		args[ evalAt ] === 'eval' &&
		args.slice( 0, evalAt ).every( ( arg ) => arg.startsWith( '--exec=' ) )
	) {
		const warm = await runWarmEval( site, args.slice( 0, evalAt ), args[ evalAt + 1 ] );
		if ( warm ) {
			return warm;
		}
	}
	return around( async () => {
		await using command = await runWpCliCommand( site, args );
		return {
			exitCode: await command.response.exitCode,
			stdout: await command.response.stdoutText,
			stderr: await command.response.stderrText,
		};
	} );
}

export const cliAgentHost: StudioAgentHost = {
	sitesRoot: STUDIO_SITES_ROOT,
	imageGenerator: resolveImageGenerator,
	sites: {
		resolve: async ( nameOrPath ) => toHostSite( await resolveSite( nameOrPath ) ),
		findByFolder: async ( folder ) => {
			const site = await findSiteByFolder( folder );
			return site && toHostSite( site );
		},
		all: async () => ( await readConfig() ).sites.map( toHostSite ),
		list: () => listSites(),
		status: ( site ) =>
			withDaemon( async () => getSiteStatus( await getSiteByFolder( site.path ) ) ),
		create: ( name, sitePath, onProgress ) =>
			runCreateSiteCommand(
				sitePath,
				{
					name,
					wpVersion: 'latest',
					phpVersion: DEFAULT_PHP_VERSION,
					fileAccess: SITE_FILE_ACCESS_ALL_FILES,
					enableHttps: false,
					noStart: false,
					skipBrowser: true,
					skipLogDetails: true,
				},
				new Logger( { onProgress } )
			),
		start: ( site, onProgress ) =>
			runStartSiteCommand( site.path, true, true, new Logger( { onProgress } ) ),
		stop: ( site, onProgress ) =>
			runStopSiteCommand( StopMode.STOP_SINGLE_SITE, site.path, new Logger( { onProgress } ) ),
		delete: ( site, deleteFiles, onProgress ) =>
			runDeleteSiteCommand( site.path, deleteFiles, new Logger( { onProgress } ) ),
		isRunning: ( site ) => withDaemon( async () => Boolean( await isServerRunning( site.id ) ) ),
		import: ( site, file, onProgress ) =>
			runImportCommand( site.path, file, false, false, new Logger( { onProgress } ) ),
		export: ( site, file, mode, onProgress ) =>
			runExportCommand(
				site.path,
				file,
				mode,
				false,
				undefined,
				false,
				false,
				new Logger( { onProgress } )
			),
		wpCliProcess: ( cwd, argv, env ) => resolveWpCliProcess( cwd, argv, env ),
		wpCli: async ( site, args ) =>
			runAgentWpCli( await getSiteByFolder( site.path ), args, withDaemon ),
	},
	previews: {
		// The site's own previews; `preview list --format json` lists every site's.
		list: async ( site ) => {
			const token = await readAuthToken();
			if ( ! token ) {
				throw new LoggerError(
					__( 'Authentication required. Please log in with `studio auth login`.' )
				);
			}
			return getSnapshotsFromConfig( token.id, site.path );
		},
		create: ( site, onProgress ) =>
			runCreatePreviewCommand( site.path, undefined, new Logger( { onProgress } ) ),
		update: ( site, hostname, overwrite, onProgress ) =>
			runUpdatePreviewCommand( site.path, hostname, overwrite, new Logger( { onProgress } ) ),
		delete: ( hostname, onProgress ) =>
			runDeletePreviewCommand(
				PreviewDeleteMode.DELETE_SINGLE_SNAPSHOT,
				hostname,
				new Logger( { onProgress } )
			),
	},
	blocksEngine: () => resolvePhpTransformer(),
	remoteHosts: HOSTS,
	// The sync commands load only when the agent pushes or pulls.
	sync: {
		connectedSites: ( site ) => connectedRemoteSites( site, true ),
		push: async ( site, options, remoteSite, onProgress ) => {
			const { runCommand } = await import( 'cli/commands/push' );
			return runCommand(
				site.path,
				parseSyncOptions( options ),
				remoteSite,
				new Logger( { onProgress } )
			);
		},
		pull: async ( site, options, remoteSite, onProgress ) => {
			if ( usesReprintPull( remoteSite ) ) {
				const [ { runCommand }, { pullSelectionFromSyncOptions } ] = await Promise.all( [
					import( 'cli/commands/pull' ),
					import( 'cli/lib/pull/pull-selection' ),
				] );
				return runCommand(
					site.path,
					remoteSite,
					false,
					pullSelectionFromSyncOptions( parseSyncOptions( options ) ),
					onProgress
				);
			}
			const { runCommand } = await import( 'cli/commands/pull-archive' );
			return runCommand(
				site.path,
				parseSyncOptions( options ),
				remoteSite,
				undefined,
				new Logger( { onProgress } )
			);
		},
	},
	tracks: {
		record: recordTracksEvent,
	},
	sendFeedback: async ( feedback ) => {
		const token = await readAuthToken();
		if ( ! token?.accessToken ) {
			throw new Error(
				`Not logged in to WordPress.com. Ask the user to log in with \`studio auth login\`, or to share feedback at ${ REPORT_ISSUE_URL }.`
			);
		}
		return sendStudioFeedback( feedback, {
			accessToken: token.accessToken,
			userAgent: getStudioUserAgent(),
		} );
	},
};
