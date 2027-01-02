import { isExperimentalFeatureEnabled } from '@studio/common/lib/experimental-features';
import { runBrowserSession } from 'cli/lib/browser-session';
import { generateSiteCertificate, getSiteCertificatePath } from 'cli/lib/certificate-manager';
import path from 'path';
import { DEFAULT_PHP_VERSION, DEFAULT_WORDPRESS_VERSION } from '@studio/common/constants';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { readConfig } from '@studio/common/lib/config/store';
import { REPORT_ISSUE_URL } from '@studio/common/lib/docs-links';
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
import { getWpComSites } from 'cli/lib/api';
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

// Each command is loaded when a tool first runs it: together they are most of the CLI, which
// `studio mcp` would otherwise hold in memory for as long as an agent app is connected.
const commands = {
	setSite: async () => ( await import( 'cli/commands/config/set' ) ).runCommand,
	domainAdd: async () => ( await import( 'cli/commands/domain/add' ) ).runCommand,
	domainCheck: async () => ( await import( 'cli/commands/domain/check' ) ).runCommand,
	domainDns: () => import( 'cli/commands/domain/dns' ),
	domainList: async () => ( await import( 'cli/commands/domain/list' ) ).runCommand,
	domainNameservers: async () => ( await import( 'cli/commands/domain/nameservers' ) ).runCommand,
	domainPrimary: async () => ( await import( 'cli/commands/domain/primary' ) ).runCommand,
	domainSearch: async () => ( await import( 'cli/commands/domain/search' ) ).runCommand,
	export: async () => ( await import( 'cli/commands/export' ) ).runCommand,
	import: async () => ( await import( 'cli/commands/import' ) ).runCommand,
	previewCreate: async () => ( await import( 'cli/commands/preview/create' ) ).runCommand,
	previewDelete: () => import( 'cli/commands/preview/delete' ),
	previewUpdate: async () => ( await import( 'cli/commands/preview/update' ) ).runCommand,
	pull: async () => ( await import( 'cli/commands/pull' ) ).runCommand,
	pullArchive: async () => ( await import( 'cli/commands/pull-archive' ) ).runCommand,
	push: async () => ( await import( 'cli/commands/push' ) ).runCommand,
	siteCopy: async () => ( await import( 'cli/commands/site/copy' ) ).runCommand,
	siteCreate: async () => ( await import( 'cli/commands/site/create' ) ).runCommand,
	siteDelete: async () => ( await import( 'cli/commands/site/delete' ) ).runCommand,
	siteList: async () => ( await import( 'cli/commands/site/list' ) ).listSites,
	siteStart: async () => ( await import( 'cli/commands/site/start' ) ).runCommand,
	siteStatus: async () => ( await import( 'cli/commands/site/status' ) ).getSiteStatus,
	siteStop: () => import( 'cli/commands/site/stop' ),
};

export const cliAgentHost: StudioAgentHost = {
	sitesRoot: STUDIO_SITES_ROOT,
	imageGenerator: resolveImageGenerator,
	browserSession: () =>
		isExperimentalFeatureEnabled( 'testingTools' ) ? runBrowserSession : undefined,
	openLiveSite: async ( remoteSite, options ) => {
		const { provider, identifier } = parseRemoteSite( remoteSite );
		return identifier
			? openLiveSite( getProviderServices( provider ), identifier, options )
			: undefined;
	},
	sites: {
		resolve: async ( nameOrPath ) => toHostSite( await resolveSite( nameOrPath ) ),
		certificate: async ( { path: folder } ) => {
			const { customDomain, enableHttps } = await getSiteByFolder( folder );
			if ( ! customDomain || ! enableHttps ) {
				return undefined;
			}
			// The site got it when it started; this only makes one that has since gone missing.
			await generateSiteCertificate( customDomain );
			return getSiteCertificatePath( customDomain );
		},
		findByFolder: async ( folder ) => {
			const site = await findSiteByFolder( folder );
			return site && toHostSite( site );
		},
		all: async () => ( await readConfig() ).sites.map( toHostSite ),
		list: async () => ( await commands.siteList() )(),
		status: ( site ) =>
			withDaemon( async () =>
				( await commands.siteStatus() )( await getSiteByFolder( site.path ) )
			),
		create: async ( name, sitePath, onProgress, options = {} ) => {
			const wpVersion = await resolveReleasedWpVersion(
				coerceWpVersionOption( options.wpVersion ?? DEFAULT_WORDPRESS_VERSION )
			);
			await using blueprint = options.blueprint
				? await (
						await import( 'cli/lib/blueprint-library' )
				  ).openBlueprintSource( untildify( options.blueprint ) )
				: undefined;
			const runCreateSiteCommand = await commands.siteCreate();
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
		set: async ( site, options, onProgress ) =>
			( await commands.setSite() )(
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
		start: async ( site, onProgress, signal ) =>
			( await commands.siteStart() )( site.path, true, true, new Logger( { onProgress } ), signal ),
		stop: async ( site, onProgress ) => {
			const { Mode, runCommand } = await commands.siteStop();
			await runCommand( Mode.STOP_SINGLE_SITE, site.path, new Logger( { onProgress } ) );
		},
		delete: async ( site, deleteFiles, onProgress ) =>
			( await commands.siteDelete() )( site.path, deleteFiles, new Logger( { onProgress } ) ),
		copy: async ( site, onProgress ) =>
			( await commands.siteCopy() )( site.path, new Logger( { onProgress } ) ),
		isRunning: ( site ) => withDaemon( async () => Boolean( await isServerRunning( site.id ) ) ),
		import: async ( site, file, onProgress ) =>
			( await commands.import() )( site.path, file, false, false, new Logger( { onProgress } ) ),
		export: async ( site, file, mode, onProgress ) =>
			( await commands.export() )( site.path, file, mode, new Logger( { onProgress } ) ),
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
			withTracksProps( tracks, async () =>
				( await commands.previewCreate() )( site.path, undefined, new Logger( { onProgress } ) )
			),
		update: ( site, hostname, overwrite, onProgress, tracks ) =>
			withTracksProps( tracks, async () =>
				( await commands.previewUpdate() )(
					site.path,
					hostname,
					overwrite,
					new Logger( { onProgress } )
				)
			),
		delete: ( hostname, onProgress, tracks ) =>
			withTracksProps( tracks, async () => {
				const { Mode, runCommand } = await commands.previewDelete();
				return runCommand( Mode.DELETE_SINGLE_SNAPSHOT, hostname, new Logger( { onProgress } ) );
			} ),
	},
	sync: {
		connectedSites: ( site ) => connectedRemoteSites( site, true ),
		push: async ( site, options, remoteSite, onProgress, _signal, flags ) =>
			( await commands.push() )(
				site.path,
				parseSyncOptions( options ),
				remoteSite,
				new Logger( { onProgress } ),
				{ overwriteLiveChanges: flags?.overwriteLiveChanges }
			),
		pull: async ( site, options, remoteSite, onProgress ) =>
			usesReprintPull( remoteSite )
				? ( await commands.pull() )(
						site.path,
						remoteSite,
						false,
						pullSelectionFromSyncOptions( parseSyncOptions( options ) ),
						onProgress
				  )
				: ( await commands.pullArchive() )(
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
		search: async ( query, options ) =>
			( await commands.domainSearch() )( { query, ...options, sitePath: STUDIO_SITES_ROOT } ),
		check: async ( domains, remoteSite ) =>
			( await commands.domainCheck() )( { domains, remoteSite, sitePath: STUDIO_SITES_ROOT } ),
		list: async ( remoteSite ) =>
			( await ( await commands.domainList() )( { remoteSite, sitePath: STUDIO_SITES_ROOT } ) )
				.domains,
		add: ( domain, options, onProgress, tracks ) =>
			withTracksProps( tracks, async () =>
				( await commands.domainAdd() )( {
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
			await (
				await commands.domainPrimary()
			)( { domain, remoteSite, sitePath: STUDIO_SITES_ROOT } );
		},
		dns: async ( ...args ) => ( await commands.domainDns() ).listRecords( ...args ),
		updateDns: async ( ...args ) => ( await commands.domainDns() ).updateRecords( ...args ),
		nameservers: async ( domain, set ) =>
			( await commands.domainNameservers() )(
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
		const { sendStudioFeedback } = await import( '@studio/common/lib/feedback' );
		return sendStudioFeedback( feedback, {
			accessToken: token.accessToken,
			userAgent: getStudioUserAgent(),
		} );
	},
};
