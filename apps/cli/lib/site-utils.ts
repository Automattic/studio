import { PROXY_PROCESS_NAME } from '@studio/common/constants';
import { readConfig } from '@studio/common/lib/config/store';
import { findPortConflict, getPortConflictMessage } from '@studio/common/lib/port-holder';
import { decodePassword } from '@studio/common/lib/passwords';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __ } from '@wordpress/i18n';
import { openBrowser } from 'cli/lib/browser';
import { getSiteUrl, isHttpsUsedByAnySite } from 'cli/lib/cli-config/sites';
import {
	isProxyProcessRunning,
	listProcesses,
	startProxyProcess,
	stopProxyProcess,
} from 'cli/lib/daemon-client';
import { addDomainToHosts } from 'cli/lib/hosts-file';
import { sudoExec } from 'cli/lib/sudo-exec';
import { getCliInstallKind } from 'cli/lib/update-notifier';
import {
	isServerRunning,
	SITE_PROCESS_PREFIX,
	subscribeForReadyOrExit,
} from 'cli/lib/wordpress-server-manager';
import { Logger, LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

async function launchProxy(): Promise< void > {
	const readyOrExit = await subscribeForReadyOrExit( PROXY_PROCESS_NAME );
	try {
		const { pmId } = await startProxyProcess();
		await readyOrExit.waitFor( pmId );
	} finally {
		readyOrExit.dispose();
	}
}

// Linux needs CAP_NET_BIND_SERVICE for ports below 1024. The DEB package grants it to its Node at
// install; the standalone CLI grants it here. Other installs run on a Node that Studio doesn't own.
function shouldGrantPrivilegedPorts( error: unknown ): boolean {
	return (
		process.platform === 'linux' &&
		getCliInstallKind() === 'standalone' &&
		/EACCES\b.*?:(80|443)\b/.test( String( error ) )
	);
}

async function launchProxyGrantingPorts( logger: Logger< LoggerAction > ): Promise< void > {
	try {
		return await launchProxy();
	} catch ( error ) {
		if ( ! shouldGrantPrivilegedPorts( error ) ) {
			throw error;
		}
		logger.reportStart(
			LoggerAction.START_PROXY,
			__( 'Asking for permission to use ports 80 and 443 for custom domains…' )
		);
		// When the grant fails, the proxy's error tells the user the command to run instead.
		await sudoExec( `setcap 'cap_net_bind_service=+ep' '${ process.execPath }'`, {
			name: 'WordPress Studio',
		} ).catch( ( grantError ) => {
			console.error( 'Error granting the proxy ports 80 and 443:', grantError );
			throw error;
		} );
	}
	await launchProxy();
}

/**
 * Whether the running proxy holds port 443, or undefined when it doesn't answer.
 */
async function isProxyServingHttps(): Promise< boolean | undefined > {
	try {
		const response = await fetch( 'http://127.0.0.1/__studio_health', {
			signal: AbortSignal.timeout( 5000 ),
		} );
		const { https } = ( await response.json() ) as { https?: unknown };
		return typeof https === 'boolean' ? https : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Starts the HTTP proxy server if it's not already running. The proxy decides whether to take
 * port 443 when it starts, so it starts again once that no longer matches the sites' HTTPS
 * settings.
 */
async function startProxyIfNeeded( logger: Logger< LoggerAction > ): Promise< void > {
	let proxyProcess = await isProxyProcessRunning();
	if ( proxyProcess ) {
		const servesHttps = await isProxyServingHttps();
		if ( servesHttps !== undefined && servesHttps !== ( await isHttpsUsedByAnySite() ) ) {
			await stopProxyProcess();
			proxyProcess = undefined;
		}
	}
	if ( ! proxyProcess ) {
		logger.reportStart( LoggerAction.START_PROXY, __( 'Starting HTTP proxy server…' ) );
		try {
			await launchProxyGrantingPorts( logger );
		} catch ( error ) {
			const conflict = await findPortConflict( String( error ) );
			throw new LoggerError(
				conflict ? getPortConflictMessage( conflict ) : __( 'Failed to start HTTP proxy server' ),
				error
			);
		}
		logger.reportSuccess( __( 'HTTP proxy server started' ) );
	} else {
		logger.reportSuccess( __( 'HTTP proxy already running' ) );
	}
}

/**
 * Builds a `/studio-auto-login` URL for `siteUrl` that lands on
 * `redirectTo` (absolute site URL, or omitted for a bare auto-login).
 * Centralised here so every caller agrees on the query-param shape
 * the studio-auto-login mu-plugin expects.
 */
export function buildAutoLoginUrl( siteUrl: string, redirectTo?: string ): string {
	const base = `${ siteUrl }/studio-auto-login`;
	if ( ! redirectTo ) {
		return base;
	}
	return `${ base }?redirect_to=${ encodeURIComponent( redirectTo ) }`;
}

export function shouldOpenSiteInBrowser( skipBrowser: boolean ): boolean {
	return (
		! skipBrowser &&
		!! process.stdout.isTTY &&
		! /^(1|true)$/i.test( process.env.STUDIO_SKIP_BROWSER ?? '' ) &&
		! process.env.CI
	);
}

/**
 * Opens the site in the browser: the Blueprint `landingPage` when the site has one, logged in so
 * admin landing pages don't bounce to the login screen, and the front page otherwise.
 */
export async function openSiteInBrowser( site: ConfigSite ): Promise< void > {
	const siteUrl = getSiteUrl( site );
	try {
		const url = site.landingPage
			? buildAutoLoginUrl( siteUrl, new URL( site.landingPage, siteUrl ).toString() )
			: `${ siteUrl }/`;
		await openBrowser( url );
	} catch ( error ) {
		// Silently fail if browser can't be opened
	}
}

/**
 * Logs site details (URL, username, password) to the console
 */
export function logSiteDetails( site: ConfigSite ): void {
	const siteUrl = getSiteUrl( site );
	console.log( __( 'Site URL: ' ), siteUrl );
	console.log( __( 'Username: ' ), site.adminUsername || 'admin' );
	if ( site.adminPassword ) {
		console.log( __( 'Password: ' ), decodePassword( site.adminPassword ) );
	}
}

/**
 * Sets up custom domain for a site before starting.
 * Handles proxy server startup, SSL certificate generation, and hosts file configuration.
 *
 * @param options.skipHostsUpdate - Skip adding domain to hosts file (useful when caller already handled it)
 */
export async function setupCustomDomain(
	site: ConfigSite,
	logger: Logger< LoggerAction >,
	options?: { skipHostsUpdate?: boolean }
): Promise< void > {
	if ( ! site.customDomain ) {
		return;
	}

	await startProxyIfNeeded( logger );

	if ( site.enableHttps && ! site.tlsKey && ! site.tlsCert ) {
		logger.reportStart( LoggerAction.GENERATE_CERT, __( 'Generating SSL certificates…' ) );
		const { generateSiteCertificate } = await import( 'cli/lib/certificate-manager' );
		await generateSiteCertificate( site.customDomain );
		logger.reportSuccess( __( 'SSL certificates generated' ) );
	}

	if ( ! options?.skipHostsUpdate ) {
		logger.reportStart( LoggerAction.ADD_DOMAIN_TO_HOSTS, __( 'Adding domain to hosts file…' ) );
		try {
			await addDomainToHosts( site.customDomain, site.port );
			logger.reportSuccess( __( 'Domain added to hosts file' ) );
		} catch ( error ) {
			throw new LoggerError( __( 'Failed to add domain to hosts file' ), error );
		}
	}
}

/**
 * Stops the HTTP proxy server if no remaining running sites need it.
 * A site needs the proxy if it has a custom domain configured.
 *
 * @param stoppedSiteIds - The ID of the site that was just stopped (to exclude from the check)
 */
export async function stopProxyIfNoSitesNeedIt(
	stoppedSiteIds: string | string[],
	logger: Logger< LoggerAction >
): Promise< void > {
	const stoppedSiteIdsArray = Array.isArray( stoppedSiteIds ) ? stoppedSiteIds : [ stoppedSiteIds ];

	const proxyProcess = await isProxyProcessRunning();
	if ( ! proxyProcess ) {
		return;
	}

	const cliConfig = await readConfig();

	const remainingSitesWithCustomDomains = cliConfig.sites.filter(
		( site ) => ! stoppedSiteIdsArray.includes( site.id ) && site.customDomain
	);

	const sitesStillRunning = await Promise.all(
		remainingSitesWithCustomDomains.map( ( site ) => isServerRunning( site.id ) )
	);

	if ( sitesStillRunning.some( ( isRunning ) => isRunning ) ) {
		return;
	}

	logger.reportStart( LoggerAction.STOP_PROXY, __( 'Stopping HTTP proxy server…' ) );
	await stopProxyProcess();
	logger.reportSuccess( __( 'HTTP proxy server stopped' ) );
}

export async function isSiteRunning( siteId: string ): Promise< boolean > {
	return ( await getSitesRunningStatus() ).get( siteId ) ?? false;
}

/**
 * Whether each saved site is running, by site id, from a single daemon call.
 */
export async function getSitesRunningStatus(): Promise< Map< string, boolean > > {
	let processes: Awaited< ReturnType< typeof listProcesses > >;
	try {
		processes = await listProcesses();
	} catch {
		// Daemon not running — all sites are stopped.
		return new Map();
	}

	// Read after connecting, which can replace an outdated daemon and restart its sites with new pids.
	const { sites } = await readConfig();
	return new Map(
		sites.map( ( site ) => {
			const processInfo = processes.find(
				( p ) => p.name === SITE_PROCESS_PREFIX + site.id && p.status === 'online'
			);
			const running =
				!! processInfo && 'pid' in processInfo && processInfo.pid === site.latestCliPid;
			return [ site.id, running ];
		} )
	);
}
