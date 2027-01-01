import path from 'path';
import { DEFAULT_PHP_VERSION, DEFAULT_WORDPRESS_VERSION } from '@studio/common/constants';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { readConfig } from '@studio/common/lib/config/store';
import { REPORT_ISSUE_URL } from '@studio/common/lib/docs-links';
import { sendStudioFeedback } from '@studio/common/lib/feedback';
import { arePathsEqual } from '@studio/common/lib/fs-utils';
import { decodePassword } from '@studio/common/lib/passwords';
import { getRemoteSites } from '@studio/common/lib/remote-sites';
import { SITE_FILE_ACCESS_ALL_FILES } from '@studio/common/lib/site-file-access';
import { usesReprintPull } from '@studio/common/lib/sync/reprint-pull';
import { getAiPayloadsPath } from '@studio/common/lib/well-known-paths';
import wpcomFactory from '@studio/common/lib/wpcom-factory';
import wpcomXhrRequest from '@studio/common/lib/wpcom-xhr-request-factory';
import { listAccountSites, openLiveSite } from '@studio/common/sites/remote-sites';
import { getProviderSites, parseRemoteSite, SITES_PROVIDER_IDS } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { getStudioUserAgent, resolveImageGenerator } from 'cli/ai/auth';
import { runCommand as runSetSiteCommand } from 'cli/commands/config/set';
import { runCommand as runDomainAddCommand } from 'cli/commands/domain/add';
import { runCommand as runDomainCheckCommand } from 'cli/commands/domain/check';
import {
	listRecords as listDnsRecords,
	updateRecords as updateDnsRecords,
} from 'cli/commands/domain/dns';
import { runCommand as runDomainListCommand } from 'cli/commands/domain/list';
import { runCommand as runNameserversCommand } from 'cli/commands/domain/nameservers';
import { runCommand as runDomainPrimaryCommand } from 'cli/commands/domain/primary';
import { runCommand as runDomainSearchCommand } from 'cli/commands/domain/search';
import { runCommand as runExportCommand } from 'cli/commands/export';
import { runCommand as runCopySiteCommand } from 'cli/commands/site/copy';
import { runCommand as runImportCommand } from 'cli/commands/import';
import { runCommand as runCreatePreviewCommand } from 'cli/commands/preview/create';
import {
	Mode as PreviewDeleteMode,
	runCommand as runDeletePreviewCommand,
} from 'cli/commands/preview/delete';
import { runCommand as runUpdatePreviewCommand } from 'cli/commands/preview/update';
import { runCommand as runPullCommand } from 'cli/commands/pull';
import { runCommand as runArchivePullCommand } from 'cli/commands/pull-archive';
import { runCommand as runPushCommand } from 'cli/commands/push';
import { runCommand as runCreateSiteCommand } from 'cli/commands/site/create';
import { runCommand as runDeleteSiteCommand } from 'cli/commands/site/delete';
import { listSites } from 'cli/commands/site/list';
import { runCommand as runStartSiteCommand } from 'cli/commands/site/start';
import { getSiteStatus } from 'cli/commands/site/status';
import { Mode as StopMode, runCommand as runStopSiteCommand } from 'cli/commands/site/stop';
import { getWpComSites } from 'cli/lib/api';
import { openBlueprintSource } from 'cli/lib/blueprint-library';
import { findSiteByFolder, getSiteByFolder, getSiteUrl } from 'cli/lib/cli-config/sites';
import { connectToDaemon, disconnectFromDaemon } from 'cli/lib/daemon-client';
import { pullSelectionFromSyncOptions } from 'cli/lib/pull/pull-selection';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { STUDIO_SITES_ROOT } from 'cli/lib/site-paths';
import { getSnapshotsFromConfig } from 'cli/lib/snapshots';
import { parseSyncOptions } from 'cli/lib/sync-api';
import { recordTracksEvent, withTracksProps } from 'cli/lib/tracks';
import { untildify } from 'cli/lib/utils';
import { isServerRunning } from 'cli/lib/wordpress-server-manager';
import { coerceWpVersionOption, resolveReleasedWpVersion } from 'cli/lib/wp-version-option';
import { authRequiredError } from 'cli/lib/wpcom-auth';
import { Logger } from 'cli/logger';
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
		adminUsername: site.adminUsername,
		adminPassword: site.adminPassword && decodePassword( site.adminPassword ),
	};
}

async function resolveSite( nameOrPath: string ): Promise< ConfigSite > {
	const { sites } = await readConfig();
	const named = sites.filter( ( site ) => site.name.toLowerCase() === nameOrPath.toLowerCase() );
	if ( named.length > 1 ) {
		const paths = named.map( ( site ) => site.path ).join( ', ' );
		throw new Error(
			`${ named.length } sites are named "${ nameOrPath }". Pass the full path of the one you mean: ${ paths }`
		);
	}

	// The agent may pass just the folder name instead of the full path.
	const site =
		named[ 0 ] ??
		( path.isAbsolute( nameOrPath )
			? undefined
			: sites.find( ( candidate ) => path.basename( candidate.path ) === nameOrPath ) ) ??
		sites.find( ( candidate ) => arePathsEqual( candidate.path, nameOrPath ) );
	if ( site ) {
		return site;
	}

	const available = sites.length
		? `Available sites: ${ sites.map( ( candidate ) => `"${ candidate.name }"` ).join( ', ' ) }`
		: 'There are no Studio sites yet.';
	throw new Error(
		`No Studio site named "${ nameOrPath }" and no Studio site at that path. ${ available }`
	);
}

async function withDaemon< T >( fn: () => Promise< T > ): Promise< T > {
	await connectToDaemon();
	try {
		return await fn();
	} finally {
		await disconnectFromDaemon();
	}
}

export const cliAgentHost: StudioAgentHost = {
	sitesRoot: STUDIO_SITES_ROOT,
	imageGenerator: resolveImageGenerator,
	openLiveSite: async ( remoteSite, options ) => {
		const { provider, identifier } = parseRemoteSite( remoteSite );
		return identifier
			? openLiveSite( getProviderServices( provider ), identifier, options )
			: undefined;
	},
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
		create: async ( name, sitePath, onProgress, options = {} ) => {
			const wpVersion = await resolveReleasedWpVersion(
				coerceWpVersionOption( options.wpVersion ?? DEFAULT_WORDPRESS_VERSION )
			);
			await using blueprint = options.blueprint
				? await openBlueprintSource( untildify( options.blueprint ) )
				: undefined;
			await runCreateSiteCommand(
				sitePath,
				{
					name,
					wpVersion,
					phpVersion: options.phpVersion ?? DEFAULT_PHP_VERSION,
					fileAccess: options.fileAccess ?? SITE_FILE_ACCESS_ALL_FILES,
					customDomain: options.customDomain,
					enableHttps: !! options.enableHttps,
					blueprint: blueprint && { contents: blueprint.blueprint, uri: blueprint.path },
					adminUsername: options.adminUsername,
					adminEmail: options.adminEmail,
					noStart: false,
					skipBrowser: true,
					skipLogDetails: true,
				},
				new Logger( { onProgress } )
			);
		},
		set: ( site, options, onProgress ) =>
			runSetSiteCommand(
				site.path,
				{
					name: options.name,
					port: options.port,
					domain: options.customDomain,
					https: options.enableHttps,
					php: options.phpVersion,
					wp: options.wpVersion && coerceWpVersionOption( options.wpVersion ),
					fileAccess: options.fileAccess,
					xdebug: options.xdebug,
					phpWorkers: options.phpWorkers,
					adminUsername: options.adminUsername,
					adminEmail: options.adminEmail,
					debugLog: options.debugLog,
					debugDisplay: options.debugDisplay,
					scriptDebug: options.scriptDebug,
					environmentType: options.environmentType,
				},
				new Logger( { onProgress } )
			),
		start: ( site, onProgress, signal ) =>
			runStartSiteCommand( site.path, true, true, new Logger( { onProgress } ), signal ),
		stop: ( site, onProgress ) =>
			runStopSiteCommand( StopMode.STOP_SINGLE_SITE, site.path, new Logger( { onProgress } ) ),
		delete: ( site, deleteFiles, onProgress ) =>
			runDeleteSiteCommand( site.path, deleteFiles, new Logger( { onProgress } ) ),
		copy: ( site, onProgress ) => runCopySiteCommand( site.path, new Logger( { onProgress } ) ),
		isRunning: ( site ) => withDaemon( async () => Boolean( await isServerRunning( site.id ) ) ),
		import: ( site, file, onProgress ) =>
			runImportCommand( site.path, file, false, false, new Logger( { onProgress } ) ),
		export: ( site, file, mode, onProgress ) =>
			runExportCommand( site.path, file, mode, new Logger( { onProgress } ) ),
		wpCli: ( site, args, signal ) =>
			withDaemon( async () => {
				signal?.throwIfAborted();
				await using command = await runWpCliCommand( await getSiteByFolder( site.path ), args );
				const stop = () => command[ Symbol.dispose ]();
				signal?.addEventListener( 'abort', stop, { once: true } );
				try {
					const output = {
						exitCode: await command.response.exitCode,
						stdout: await command.response.stdoutText,
						stderr: await command.response.stderrText,
					};
					signal?.throwIfAborted();
					return output;
				} finally {
					signal?.removeEventListener( 'abort', stop );
				}
			} ),
	},
	previews: {
		// The site's own previews; `preview list --format json` lists every site's.
		list: async ( site ) => {
			const token = await readAuthToken();
			if ( ! token ) {
				throw authRequiredError();
			}
			return getSnapshotsFromConfig( token.id, site.path );
		},
		// The preview commands' events carry the agent session that made the change.
		create: ( site, onProgress, tracks ) =>
			withTracksProps( tracks, () =>
				runCreatePreviewCommand( site.path, undefined, new Logger( { onProgress } ) )
			),
		update: ( site, hostname, overwrite, onProgress, tracks ) =>
			withTracksProps( tracks, () =>
				runUpdatePreviewCommand( site.path, hostname, overwrite, new Logger( { onProgress } ) )
			),
		delete: ( hostname, onProgress, tracks ) =>
			withTracksProps( tracks, () =>
				runDeletePreviewCommand(
					PreviewDeleteMode.DELETE_SINGLE_SNAPSHOT,
					hostname,
					new Logger( { onProgress } )
				)
			),
	},
	sync: {
		connectedSites: ( site ) => connectedRemoteSites( site, true ),
		push: async ( site, options, remoteSite, onProgress, _signal, flags ) =>
			runPushCommand(
				site.path,
				parseSyncOptions( options ),
				remoteSite,
				new Logger( { onProgress } ),
				{ overwriteLiveChanges: flags?.overwriteLiveChanges }
			),
		pull: async ( site, options, remoteSite, onProgress ) =>
			usesReprintPull( remoteSite )
				? runPullCommand(
						site.path,
						remoteSite,
						false,
						pullSelectionFromSyncOptions( parseSyncOptions( options ) ),
						onProgress
				  )
				: runArchivePullCommand(
						site.path,
						parseSyncOptions( options ),
						remoteSite,
						undefined,
						new Logger( { onProgress } )
				  ),
	},
	wpcom: {
		token: async () => ( await readAuthToken() )?.accessToken,
		sites: async () => {
			const token = await readAuthToken();
			return token ? getWpComSites( token.accessToken ) : [];
		},
		request: async ( method, path, query, body ) => {
			const token = await readAuthToken();
			if ( ! token?.accessToken ) {
				throw authRequiredError();
			}
			const wpcom = wpcomFactory( token.accessToken, wpcomXhrRequest );
			switch ( method ) {
				case 'GET':
					return wpcom.req.get( path, query );
				case 'POST':
					return wpcom.req.post( path, query, body );
				case 'PUT':
					return wpcom.req.put( path, query, body );
				case 'DELETE':
					// wpcom.js's req.del() sends a POST, which wp/v2 handles as an update. req.get()
					// keeps an explicit method and, unlike req.post(), leaves the query as the query.
					return wpcom.req.get( { path, method: 'DELETE' }, query );
			}
		},
		get payloadsDirectory() {
			return getAiPayloadsPath();
		},
	},
	// The agent names the WordPress.com site itself: `sitePath` is no site, so none is picked for it.
	domains: {
		search: ( query, options ) =>
			runDomainSearchCommand( { query, ...options, sitePath: STUDIO_SITES_ROOT } ),
		check: ( domains, remoteSite ) =>
			runDomainCheckCommand( { domains, remoteSite, sitePath: STUDIO_SITES_ROOT } ),
		list: async ( remoteSite ) =>
			( await runDomainListCommand( { remoteSite, sitePath: STUDIO_SITES_ROOT } ) ).domains,
		add: ( domain, options, onProgress, tracks ) =>
			withTracksProps( tracks, () =>
				runDomainAddCommand( {
					domain,
					...options,
					sitePath: STUDIO_SITES_ROOT,
					logger: new Logger( { onProgress } ),
					attribution: {
						source: tracks?.client ?? 'studio-code',
						aiSessionId: tracks?.ai_session_id,
					},
				} )
			),
		setPrimary: async ( domain, remoteSite ) => {
			await runDomainPrimaryCommand( { domain, remoteSite, sitePath: STUDIO_SITES_ROOT } );
		},
		dns: listDnsRecords,
		updateDns: updateDnsRecords,
		nameservers: ( domain, set ) =>
			runNameserversCommand(
				set === 'wpcom' ? { domain, wpcom: true } : { domain, nameservers: set }
			),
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
