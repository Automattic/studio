/**
 * Native PHP site server — our "Poor Man's php-fpm".
 *
 * Runs a WordPress site as an on-demand pool of `php -S … router.php` workers with a
 * Node.js HTTP proxy in front that load-balances requests across them: a cheap
 * stand-in for fpm-style process concurrency, not a real FastCGI process manager.
 */

import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { writeStudioMuPlugins } from '@studio/common/lib/mu-plugins';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import {
	getSiteFileAccess,
	SITE_FILE_ACCESS_SITE_DIRECTORY,
} from '@studio/common/lib/site-file-access';
import { getSitePhpWorkers } from '@studio/common/lib/site-php-workers';
import { getMuPluginsPath } from '@studio/common/lib/well-known-paths';
import { getSiteEmailDirectory } from '@studio/common/sites/site-email-path';
import { z } from 'zod';
import {
	managerMessageSchema,
	ChildMessageRaw,
	ServerConfig,
	SiteStartPhase,
} from 'cli/lib/types/wordpress-server-ipc';
import { requestSetAdminCredentials } from './lib/admin-credentials';
import {
	getPhpMyAdminPath,
	installBundledPhpMyAdmin,
} from './lib/dependency-management/phpmyadmin';
import {
	claimPackedFiles,
	refreshPackedFiles,
	releasePackedFiles,
	scanWordPressFiles,
} from './lib/native-php/antivirus-scan';
import { whilePreinstallingWpOrgPackages } from './lib/native-php/blueprint-preinstall';
import { runBlueprint } from './lib/native-php/blueprints';
import { containsPath, dropCoveredPaths } from './lib/native-php/open-basedir';
import { killAllLivePhpProcesses, spawnPhpProcess } from './lib/native-php/php-process';
import {
	getNativePhpMyAdminWpEnvPath,
	getPhpMyAdminSessionPath,
	writeNativePhpMyAdminWpEnv,
} from './lib/native-php/phpmyadmin';
import {
	ensureWpConfig,
	installWordPress,
	writeSiteUrlPrependFile,
} from './lib/native-php/site-setup';
import { getPackedFilesIndexPath } from './lib/native-php/site-runtime';
import { StaticFiles } from './lib/native-php/static-files';
import { PhpWorkerPool } from './lib/native-php/worker-pool';
import { getSiteDatabasePath } from './lib/sqlite-collations';
import { SymlinkWatcher, collectSymlinkAllowlistEntries } from './lib/symlinks';

const ROUTER_PATH = path.resolve( import.meta.dirname, 'php', 'router.php' );
// Files router.php requires itself, which open_basedir must allow like the router.
const ROUTER_HELPER_PATHS = [
	path.resolve( import.meta.dirname, 'php', 'missing-image-size.php' ),
];
const FINISH_INSTALL_PATH = path.resolve( import.meta.dirname, 'php', 'finish-install.php' );

// A worker started after idle compiles WordPress again, which takes seconds on Windows, and
// wp-admin and the editor send several requests at once after a pause. Long enough that
// pauses while working keep the workers; a site left alone still drops to one.
const PHP_WORKER_IDLE_TIMEOUT_MS = 10 * 60_000;
const WORKER_EXIT_GRACE_MS = 50;

let phpWorkerPool: PhpWorkerPool | null = null;
// One server per loopback address, all on the site's port.
let phpProxyServer: http.Server[] | null = null;
let restartingPromise: Promise< void > | null = null;
let startupAbortController: AbortController | null = null;
let packAbortController: AbortController | null = null;
// Whether PHP would still wait for antivirus software to scan the files the site's ZIP has.
let needsPackedFiles = false;
let startingPromise: Promise< void > | null = null;
// The `start-server` message whose start is running, so its step times reach only that caller.
let startingMessageId: string | null = null;
let blueprintQueue: Promise< unknown > = Promise.resolve();

// Symlink-aware open_basedir state. The allowlist is written into each start's
// prepend file and PHP only lets a running request narrow open_basedir, so when a
// new symlink appears under the site directory we restart the PHP server with an
// updated allowlist.
//
// Held as two sets so a rescan can replace the scanned half wholesale: static
// entries are fixed for the life of the server, while symlink targets come and go
// as plugins and themes are linked and unlinked.
const staticOpenBasedirAllowlist: Set< string > = new Set();
let symlinkOpenBasedirAllowlist: Set< string > = new Set();
// The list the running workers were started with. A rescan diffs against it:
// added entries need a restart, removed ones can wait.
let appliedOpenBasedirAllowlist: string[] = [];
let symlinkWatcher: SymlinkWatcher | null = null;
let symlinkRestartTimer: NodeJS.Timeout | null = null;
let runningConfig: ServerConfig | null = null;

const SYMLINK_RESTART_DEBOUNCE_MS = 750;

// "Site directory" file access applies the open_basedir jail and
// disable_functions list; "all files" runs PHP unrestricted.
function isFileAccessRestricted( config: ServerConfig ): boolean {
	return getSiteFileAccess( config ) === SITE_FILE_ACCESS_SITE_DIRECTORY;
}

function getEffectiveOpenBasedirAllowlist(): string[] {
	return dropCoveredPaths( [ ...staticOpenBasedirAllowlist, ...symlinkOpenBasedirAllowlist ] );
}

function isCoveredByOpenBasedirAllowlist( target: string ): boolean {
	return [ ...staticOpenBasedirAllowlist, ...symlinkOpenBasedirAllowlist ].some( ( entry ) =>
		containsPath( entry, target )
	);
}

function clearOpenBasedirAllowlist(): void {
	staticOpenBasedirAllowlist.clear();
	symlinkOpenBasedirAllowlist = new Set();
	appliedOpenBasedirAllowlist = [];
}

function logToConsole( ...args: Parameters< typeof console.log > ) {
	console.log( `[PHP Server]`, ...args );
}

function errorToConsole( ...args: Parameters< typeof console.error > ) {
	console.error( `[PHP Server]`, ...args );
}

// phpMyAdmin pins to worker 0 because its file-based session store belongs to a
// single worker. WordPress keeps its state in the database, so every other
// request, POSTs included, balances across the pool.
export function shouldUsePrimaryWorker( req: http.IncomingMessage ): boolean {
	return ( req.url ?? '/' ).startsWith( '/phpmyadmin' );
}

export async function waitForServerReady( url: string, signal?: AbortSignal ): Promise< boolean > {
	// A refused connection fails at once, and the site's start waits on this.
	const pollIntervalMs = 10;
	const timeoutMs = 30_000;
	const deadline = Date.now() + timeoutMs;

	while ( true ) {
		signal?.throwIfAborted();
		try {
			const response = await fetch( url, {
				redirect: 'manual',
				signal,
				headers: { 'X-Studio-Start-Check': '1' },
			} );
			// Leaving the body unread can crash undici's parser when the server closes the
			// connection to end the response, as the PHP dev server does.
			await response.body?.cancel();
			const location = response.headers.get( 'location' );
			return (
				response.status >= 300 &&
				response.status < 400 &&
				location !== null &&
				new URL( location, url ).pathname === '/wp-admin/install.php'
			);
		} catch {
			signal?.throwIfAborted();
			if ( Date.now() > deadline ) {
				throw new Error( `PHP server did not start within ${ timeoutMs }ms` );
			}
			await new Promise< void >( ( resolve ) => setTimeout( resolve, pollIntervalMs ) );
		}
	}
}

// Reports how long a completed start step took. A failed start reports only the steps it finished.
function reportPhase( phase: SiteStartPhase, startedAt: number ): void {
	if ( ! startingMessageId ) {
		return;
	}
	const message: ChildMessageRaw = {
		originalMessageId: startingMessageId,
		topic: 'start-phase',
		data: { phase, ms: Date.now() - startedAt },
	};
	process.send?.( message );
}

async function timePhase< T >( phase: SiteStartPhase, run: () => Promise< T > ): Promise< T > {
	const startedAt = Date.now();
	const result = await run();
	reportPhase( phase, startedAt );
	return result;
}

// Installs the Blueprint's WordPress.org plugins and themes while `setUp` installs WordPress.
function preinstallingBlueprintPackages< T >(
	config: ServerConfig,
	blueprint: ServerConfig[ 'blueprint' ],
	signal: AbortSignal,
	setUp: () => Promise< T >
): Promise< T > {
	return whilePreinstallingWpOrgPackages(
		config.sitePath,
		blueprint?.contents,
		{
			signal,
			onActivity: () => process.send?.( { topic: 'activity' } ),
			onError: ( { kind, slug }, error ) =>
				errorToConsole( `Leaving the ${ kind } "${ slug }" to the Blueprint runner:`, error ),
		},
		setUp
	);
}

async function setAdminCredentials( config: ServerConfig, signal: AbortSignal ): Promise< void > {
	try {
		await requestSetAdminCredentials( config, signal );
	} catch ( error ) {
		throw new Error(
			`Failed to set admin credentials: ${
				error instanceof Error ? error.message : String( error )
			}`
		);
	}
}

// The symlink watcher is used to detect new symlinks in wp-content and its subdirectories. When a
// new symlink is detected, it is added to the open_basedir allow list and the server is restarted.
function startSymlinkWatcher( sitePath: string ): void {
	if ( symlinkWatcher ) {
		return;
	}

	// chokidar is configured not to follow symlinks, so watching a pulled site's
	// wp-content link would watch the link and nothing behind it.
	let wpContentPath = path.join( sitePath, 'wp-content' );
	try {
		wpContentPath = fs.realpathSync.native( wpContentPath );
	} catch {
		// Not there yet — the watcher simply reports nothing.
	}
	const watcher = new SymlinkWatcher();
	watcher.on( 'symlink', ( target, symlinkPath ) => {
		// Covered means an existing entry already grants the target — usually the
		// site directory itself, since a site's own symlinks resolve back inside it.
		// Restarting for those would cost a request drop and buy nothing.
		if ( isCoveredByOpenBasedirAllowlist( target ) ) {
			return;
		}

		logToConsole( `Detected new symlink at ${ symlinkPath } -> ${ target }` );
		symlinkOpenBasedirAllowlist.add( target );
		scheduleAllowlistRestart();
	} );

	watcher.on( 'error', ( error ) => {
		errorToConsole( 'Symlink watcher error (will attempt to recover):', error );
	} );

	watcher.on( 'unrecoverable', ( error ) => {
		errorToConsole(
			'Symlink watcher gave up. New plugin/theme symlinks under wp-content will not be auto-allowed until the site is restarted.',
			error
		);
	} );

	watcher.on( 'restart', () => {
		// Events fired while the watcher was dead are lost. Re-scan the site and
		// rebuild the scanned half of the allowlist from what is actually on disk.
		void reconcileSymlinkAllowlist( sitePath );
	} );

	// Watch wp-content and its subdirectories for symlinks
	watcher.start( wpContentPath, 2 );
	symlinkWatcher = watcher;
}

// Rescans the site and replaces the scanned half of the allowlist, so targets that
// disappeared while the watcher was dead drop out instead of accumulating for the
// life of the server. Safe as a wholesale replacement because the scan covers a
// superset of what the watcher reports.
//
// Only new grants justify a restart: without them PHP is being denied access it
// should have. A list that merely shrank is an over-grant, and restarting to
// narrow it would drop in-flight requests and reset opcache for nothing the user
// can see — the narrower list lands on the next restart that happens anyway.
async function reconcileSymlinkAllowlist( sitePath: string ): Promise< void > {
	let entries: string[];
	try {
		entries = await collectSymlinkAllowlistEntries( sitePath );
	} catch ( error ) {
		errorToConsole( 'Failed to reconcile symlink allowlist after watcher restart:', error );
		return;
	}

	symlinkOpenBasedirAllowlist = new Set( entries );

	const added = getEffectiveOpenBasedirAllowlist().filter(
		( entry ) => ! appliedOpenBasedirAllowlist.some( ( applied ) => containsPath( applied, entry ) )
	);
	if ( added.length ) {
		logToConsole( `Discovered symlink target(s) after watcher restart: ${ added.join( ', ' ) }` );
		scheduleAllowlistRestart();
	}
}

async function stopSymlinkWatcher(): Promise< void > {
	if ( symlinkRestartTimer ) {
		clearTimeout( symlinkRestartTimer );
		symlinkRestartTimer = null;
	}

	const watcher = symlinkWatcher;
	symlinkWatcher = null;
	if ( watcher ) {
		try {
			await watcher.stop();
		} catch ( error ) {
			errorToConsole( 'Failed to close symlink watcher:', error );
		}
	}
}

function scheduleAllowlistRestart(): void {
	if ( symlinkRestartTimer ) {
		clearTimeout( symlinkRestartTimer );
	}
	symlinkRestartTimer = setTimeout( () => {
		symlinkRestartTimer = null;
		logToConsole( `open_basedir extended with new symlink target(s); restarting PHP server` );
		restartingPromise ??= restartPhpServer().finally( () => {
			restartingPromise = null;
		} );
	}, SYMLINK_RESTART_DEBOUNCE_MS );
}

async function restartPhpServer(): Promise< void > {
	const config = runningConfig;
	if ( ! config || ! phpProxyServer ) {
		return;
	}

	try {
		await stopCurrentPhpServer();
		if ( runningConfig === config ) {
			await doStartServer( config, undefined, PHP_WORKER_IDLE_TIMEOUT_MS );
			phpWorkerPool?.enableIdleTimeout();
		}
	} catch ( error ) {
		errorToConsole( `Failed to restart PHP server:`, error );
		process.exit( 1 );
	}
}

async function closePhpProxyServer(): Promise< void > {
	const proxyServers = phpProxyServer;
	phpProxyServer = null;

	if ( ! proxyServers ) {
		return;
	}

	await Promise.all(
		proxyServers.map( ( proxyServer ) =>
			new Promise< void >( ( resolve ) => {
				proxyServer.close( () => resolve() );
				// The PHP workers are about to be killed, so no open request can be answered. Drop the
				// connections rather than waiting for clients to end them.
				proxyServer.closeAllConnections();
			} ).catch( () => {} )
		)
	);
}

async function stopCurrentPhpServer(): Promise< void > {
	const pool = phpWorkerPool;
	phpWorkerPool = null;
	await Promise.all( [ closePhpProxyServer(), pool?.stop() ] );
}

async function proxyRequestToPhpWorker(
	pool: PhpWorkerPool,
	config: ServerConfig,
	req: http.IncomingMessage,
	res: http.ServerResponse,
	staticFiles: StaticFiles
): Promise< void > {
	pool.noteActivity();
	if ( staticFiles.answer( req, res ) ) {
		return;
	}

	// A request can wait for a free worker after its client left, as WP-Cron's does. Read
	// the body now, or a request that arrived in full never reaches PHP.
	const body = req.pipe( new PassThrough() );
	const { ready, release } = pool.acquire( shouldUsePrimaryWorker( req ) );
	let port: number;
	try {
		port = await ready;
	} catch ( error ) {
		errorToConsole(
			`Failed to select PHP worker: ${
				error instanceof Error ? error.stack ?? error.message : String( error )
			}`
		);
		release();
		if ( ! res.destroyed ) {
			res.writeHead( 503 );
			res.end( 'Service temporarily unavailable' );
		}
		return;
	}

	if ( res.destroyed && ! body.writableEnded ) {
		release();
		return;
	}

	const headers = { ...req.headers };
	headers.host = req.headers.host ?? `localhost:${ config.port }`;
	delete headers.connection;
	delete headers[ 'proxy-connection' ];

	const proxyReq = http.request(
		{
			hostname: '127.0.0.1',
			port,
			path: req.url,
			method: req.method,
			headers,
		},
		( proxyRes ) => {
			// PHP's built-in server closes every connection; keep the browser's open.
			delete proxyRes.headers.connection;
			staticFiles.addValidators( req, proxyRes.statusCode, proxyRes.headers );
			res.writeHead( proxyRes.statusCode ?? 502, proxyRes.headers );
			proxyRes.once( 'end', release );
			proxyRes.once( 'close', () => {
				if ( ! proxyRes.complete ) {
					res.destroy();
				}
			} );
			proxyRes.on( 'error', () => res.destroy() );
			if ( res.destroyed ) {
				proxyRes.resume();
			} else {
				proxyRes.pipe( res );
				res.once( 'close', () => proxyRes.resume() );
			}
		}
	);

	let failed = false;
	proxyReq.once( 'close', () => {
		// A killed worker drops its connections just before this process hears that it exited. Wait
		// for that, so the next request in line isn't sent to it.
		if ( failed ) {
			setTimeout( release, WORKER_EXIT_GRACE_MS );
		} else {
			release();
		}
	} );
	proxyReq.on( 'error', ( error ) => {
		failed = true;
		if ( ! res.headersSent ) {
			res.writeHead( 502 );
		}
		res.end( `PHP worker proxy error: ${ error.message }` );
	} );

	// Let PHP finish a dispatched request even when the client disconnects.
	res.once( 'close', () => {
		if ( ! req.complete ) {
			proxyReq.destroy();
		}
	} );
	body.pipe( proxyReq );
}

// `localhost` resolves to one address (`::1` on Windows), and VPN tools that block IPv6
// block `::1` too. Listening on both lets clients of `localhost` fall back to IPv4.
const PROXY_ADDRESSES = [ '127.0.0.1', '::1' ];

function listenOn( server: http.Server, port: number, host: string ): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		const onError = ( error: Error ) => reject( error );
		server.once( 'error', onError );
		server.listen( port, host, () => {
			server.removeListener( 'error', onError );
			resolve();
		} );
	} );
}

function closeProxyServers( servers: http.Server[] ): void {
	for ( const server of servers ) {
		server.close();
		server.closeAllConnections();
	}
}

async function startPhpProxyServer(
	pool: PhpWorkerPool,
	config: ServerConfig,
	stopSignal?: AbortSignal
): Promise< http.Server[] > {
	const staticFiles = new StaticFiles( config.sitePath );
	const handleRequest: http.RequestListener = ( req, res ) => {
		void proxyRequestToPhpWorker( pool, config, req, res, staticFiles );
	};

	const servers: http.Server[] = [];
	const aborted = new Promise< never >( ( _resolve, reject ) => {
		stopSignal?.addEventListener( 'abort', () => {
			closeProxyServers( servers );
			reject( new DOMException( 'Aborted', 'AbortError' ) );
		} );
	} );
	aborted.catch( () => {} );

	try {
		let port = config.port;
		let missingAddressError: unknown;
		for ( const host of PROXY_ADDRESSES ) {
			stopSignal?.throwIfAborted();
			const server = http.createServer( handleRequest );
			try {
				await Promise.race( [ listenOn( server, port, host ), aborted ] );
			} catch ( error ) {
				server.close();
				const code = ( error as NodeJS.ErrnoException ).code;
				// An address the machine lacks (IPv6 turned off) can't hold the port.
				if ( code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT' ) {
					missingAddressError = error;
					continue;
				}
				throw error;
			}
			servers.push( server );
			// With port 0, the other address takes the port the first one got.
			port = ( server.address() as AddressInfo ).port;
		}
		if ( servers.length === 0 ) {
			throw missingAddressError;
		}
		stopSignal?.throwIfAborted();
	} catch ( error ) {
		closeProxyServers( servers );
		throw error;
	}

	return servers;
}

export async function startServer(
	config: ServerConfig,
	signal: AbortSignal,
	idleTimeoutMs = PHP_WORKER_IDLE_TIMEOUT_MS
): Promise< void > {
	if ( phpProxyServer || restartingPromise ) {
		logToConsole( `Server already running` );
		return;
	}

	const phpVersion = resolveSupportedPhpVersion( config.phpVersion ?? '' );
	startupAbortController = new AbortController();
	const stopSignal = AbortSignal.any( [ signal, startupAbortController.signal ] );

	const deferInstallCheck =
		! config.blueprint && fs.existsSync( getSiteDatabasePath( config.sitePath ) );
	// Set when this start ran the installer, which created the admin user with the
	// configured credentials, and no Blueprint ran after it that could change them.
	let credentialsJustInstalled = false;

	try {
		needsPackedFiles = await claimPackedFiles( config.siteId );
		void scanWordPressFiles( config.sitePath, phpVersion, stopSignal, config.siteId );
		stopSignal.throwIfAborted();

		const blueprint = ! deferInstallCheck ? config.blueprint : undefined;
		const installed = await preinstallingBlueprintPackages(
			config,
			blueprint,
			stopSignal,
			async () => {
				await timePhase( 'wp_config', () =>
					ensureWpConfig( config.sitePath, phpVersion, stopSignal, config )
				);
				stopSignal.throwIfAborted();

				await writeStudioMuPlugins( config.sitePath, config.isWpAutoUpdating, config.siteId );
				stopSignal.throwIfAborted();

				if ( deferInstallCheck ) {
					return false;
				}
				return timePhase( 'wordpress_install', () =>
					installWordPress( config, phpVersion, stopSignal, FINISH_INSTALL_PATH, logToConsole )
				);
			}
		);
		stopSignal.throwIfAborted();

		if ( ! deferInstallCheck ) {
			credentialsJustInstalled = installed && ! blueprint;
			if ( blueprint ) {
				await timePhase( 'blueprint', () =>
					runBlueprint( config, blueprint, phpVersion, stopSignal )
				);
				stopSignal.throwIfAborted();
			}
		}

		void installBundledPhpMyAdmin().catch( ( error ) =>
			errorToConsole( 'Failed to unpack phpMyAdmin:', error )
		);
		const phpMyAdminPath = getPhpMyAdminPath();

		// With "all files" access the allowlist stays empty, which disables
		// open_basedir entirely (see writeSiteUrlPrependFile).
		if ( isFileAccessRestricted( config ) ) {
			staticOpenBasedirAllowlist.add( config.sitePath );
			staticOpenBasedirAllowlist.add( ROUTER_PATH );
			ROUTER_HELPER_PATHS.forEach( ( entry ) => staticOpenBasedirAllowlist.add( entry ) );
			if ( phpMyAdminPath ) {
				staticOpenBasedirAllowlist.add( phpMyAdminPath );
			}
			staticOpenBasedirAllowlist.add( getNativePhpMyAdminWpEnvPath( config ) );
			staticOpenBasedirAllowlist.add( getPhpMyAdminSessionPath( config ) );
			// The whole root, not this start's hashed folder: a WP-CLI run from another
			// Studio version or with other settings can repoint the loader while the
			// server runs.
			staticOpenBasedirAllowlist.add( getMuPluginsPath() );
			staticOpenBasedirAllowlist.add( os.tmpdir() );
			config.openBasedirAllowList?.forEach( ( entry ) => staticOpenBasedirAllowlist.add( entry ) );

			// Snapshot existing symlink targets so open_basedir grants them upfront. New
			// symlinks added while the server runs are picked up by startSymlinkWatcher
			// below and trigger a debounced restart with an extended allowlist.
			// wp-content is scanned separately: on a Reprint-pulled site it is a symlink
			// into the pull's raw directory, and a scan of the site alone stops on that
			// link and never sees the symlinked plugins and themes behind it.
			symlinkOpenBasedirAllowlist = await timePhase(
				'symlink_scan',
				async () =>
					new Set( [
						...( await collectSymlinkAllowlistEntries( config.sitePath ) ),
						...( await collectSymlinkAllowlistEntries(
							path.join( config.sitePath, 'wp-content' )
						) ),
					] )
			);
			stopSignal.throwIfAborted();
		}

		runningConfig = config;

		await doStartServer( config, stopSignal, idleTimeoutMs, async ( needsInstallation ) => {
			if ( deferInstallCheck && needsInstallation ) {
				credentialsJustInstalled = await timePhase( 'wordpress_install', () =>
					installWordPress(
						config,
						phpVersion,
						stopSignal,
						FINISH_INSTALL_PATH,
						logToConsole,
						true
					)
				);
				stopSignal.throwIfAborted();
			}
		} );
		stopSignal.throwIfAborted();
		if ( ! credentialsJustInstalled ) {
			await timePhase( 'admin_credentials', () => setAdminCredentials( config, stopSignal ) );
			stopSignal.throwIfAborted();
		}
		phpWorkerPool?.enableIdleTimeout();
		await releasePackedFiles( config.siteId );
		void packSiteFiles( config, phpVersion );
	} catch ( error ) {
		await stopCurrentPhpServer();
		killPhpProcess();
		await stopSymlinkWatcher();
		runningConfig = null;
		clearOpenBasedirAllowlist();

		if ( stopSignal.aborted ) {
			logToConsole( `Aborted start server operation:`, error );
		} else {
			errorToConsole( `Failed to start server:`, error );
		}

		throw error;
	} finally {
		startupAbortController = null;
	}
}

async function packSiteFiles(
	config: ServerConfig,
	phpVersion: ReturnType< typeof resolveSupportedPhpVersion >
): Promise< void > {
	if ( process.platform !== 'win32' ) {
		return;
	}
	packAbortController = new AbortController();
	const { signal } = packAbortController;
	try {
		if ( await refreshPackedFiles( config.sitePath, phpVersion, config.siteId, signal ) ) {
			logToConsole(
				'A file this site loaded from its ZIP was blocked or replaced; restarting PHP server'
			);
			restartingPromise ??= restartPhpServer().finally( () => {
				restartingPromise = null;
			} );
		}
	} catch ( error ) {
		if ( ! signal.aborted ) {
			errorToConsole( `Failed to pack the site's files for its next start:`, error );
		}
	} finally {
		needsPackedFiles = false;
	}
}

async function doStartServer(
	config: ServerConfig,
	stopSignal: AbortSignal | undefined,
	idleTimeoutMs: number,
	onWorkersReady?: ( needsInstallation: boolean ) => Promise< void >
): Promise< void > {
	const phpVersion = resolveSupportedPhpVersion( config.phpVersion ?? '' );
	// Recorded before spawning so a later rescan can diff against what the workers
	// were actually given, including on the failure paths that tear the pool down.
	const openBasedirAllowlist = getEffectiveOpenBasedirAllowlist();
	appliedOpenBasedirAllowlist = openBasedirAllowlist;
	const workerCount = getSitePhpWorkers( config );

	logToConsole(
		`Spawning native PHP worker pool with up to ${ workerCount } workers on public port ${ config.port }`
	);

	const workersStartedAt = Date.now();
	let serving = false;
	try {
		const phpMyAdminWpEnvPath = await writeNativePhpMyAdminWpEnv( config );
		const siteUrl = config.absoluteUrl || `http://localhost:${ config.port }`;
		const siteHost = new URL( siteUrl ).hostname;
		const autoPrependFile = writeSiteUrlPrependFile(
			config.siteId,
			siteUrl,
			config.autoPrependFile,
			openBasedirAllowlist
		);
		// Created up front so the folder opens from the app before the site sends any email.
		// The site still starts without it: sendmail.php then reports each email it can't save.
		const emailDirectory = getSiteEmailDirectory( config.siteId );
		try {
			fs.mkdirSync( emailDirectory, { recursive: true } );
		} catch ( error ) {
			errorToConsole( `Failed to create the email folder ${ emailDirectory }:`, error );
		}
		const pool = new PhpWorkerPool(
			workerCount,
			idleTimeoutMs,
			( index, workerPort ) => {
				const phpAddress = `127.0.0.1:${ workerPort }`;
				logToConsole( `Spawning PHP worker ${ index + 1 }/${ workerCount } on ${ phpAddress }` );
				// Workers are spawned without `detached`, so they share this wrapper's process
				// group. That lets the daemon's group-kill reach every worker in one signal.
				const serverChild = spawnPhpProcess( [ '-S', phpAddress, ROUTER_PATH ], {
					phpVersion,
					siteFolder: config.sitePath,
					env: {
						STUDIO_PHPMYADMIN_PATH: getPhpMyAdminPath() ?? '',
						STUDIO_PHPMYADMIN_SUPPORTED: config.phpMyAdminSupported === false ? '0' : '1',
						STUDIO_NATIVE_PHPMYADMIN_WP_ENV_PATH: phpMyAdminWpEnvPath,
						STUDIO_PHPMYADMIN_SESSION_PATH: getPhpMyAdminSessionPath( config ),
						STUDIO_SITE_HOST: siteHost,
						// router.php refuses a request the prepend didn't jail.
						STUDIO_OPEN_BASEDIR_REQUIRED: openBasedirAllowlist.length ? '1' : '0',
					},
					disallowRiskyFunctions: isFileAccessRestricted( config ),
					enableXdebug: config.enableXdebug,
					autoPrependFile,
					emailDirectory,
					workerIndex: index,
				} );

				// Report every worker pid to the daemon. The shared process group already lets
				// the daemon clean these up, but the individual pids give it a direct fallback.
				if ( serverChild.pid !== undefined ) {
					const message: ChildMessageRaw = {
						topic: 'server-process-started',
						data: { pid: serverChild.pid },
					};
					process.send?.( message );
				}

				serverChild.once( 'exit', () => {
					if ( serverChild.pid !== undefined && process.connected ) {
						process.send?.( { topic: 'server-process-stopped', data: { pid: serverChild.pid } } );
					}
				} );
				return serverChild;
			},
			errorToConsole,
			( index, code, signalName ) => {
				errorToConsole(
					`PHP worker ${
						index + 1
					}/${ workerCount } exited unexpectedly (code: ${ code }, signal: ${ signalName })`
				);
				if ( needsPackedFiles ) {
					// In case loading from the ZIP crashed it.
					fs.rmSync( getPackedFilesIndexPath( config.siteId ), { force: true } );
				}
				// A site that can't start says so. One that's running keeps its other workers.
				if ( ! serving ) {
					killAllLivePhpProcesses();
					process.exit( code ?? 1 );
				}
			},
			async ( port, signal ) => {
				if ( needsPackedFiles ) {
					// The same check has this worker load WordPress from the ZIP too.
					await waitForServerReady( `http://127.0.0.1:${ port }/`, signal );
				}
			}
		);
		phpWorkerPool = pool;
		const primaryPort = await pool.startPrimary( stopSignal );
		const needsInstallation = await waitForServerReady(
			`http://127.0.0.1:${ primaryPort }/`,
			stopSignal
		);
		reportPhase( 'php_workers', workersStartedAt );
		await onWorkersReady?.( needsInstallation );

		// The proxy serves requests once it listens, and the worker behind it has already answered.
		phpProxyServer = await startPhpProxyServer( pool, config, stopSignal );
		serving = true;
		stopSignal?.throwIfAborted();

		// Watch for symlinks created after startup. The allowlist is fixed for the
		// life of the workers, so the watcher triggers a debounced restart with an updated
		// allowlist when a new symlink target is discovered. With "all files"
		// access there is no open_basedir to extend, so no watcher is needed.
		if ( isFileAccessRestricted( config ) ) {
			startSymlinkWatcher( config.sitePath );
		}
	} catch ( error ) {
		await stopCurrentPhpServer();
		await stopSymlinkWatcher();
		throw error;
	}
}

enum StopServerResult {
	ABORTED_STARTUP = 'ABORTED_STARTUP',
	OK = 'OK',
}

async function stopServer(): Promise< StopServerResult > {
	if ( startupAbortController ) {
		logToConsole( 'Startup operation in progress. Aborting it to stop the server…' );
		startupAbortController.abort();
		return StopServerResult.ABORTED_STARTUP;
	}

	runningConfig = null;
	packAbortController?.abort();
	await stopSymlinkWatcher();
	await restartingPromise;
	await stopSymlinkWatcher();
	clearOpenBasedirAllowlist();

	await stopCurrentPhpServer();

	logToConsole( 'Server stopped gracefully' );
	return StopServerResult.OK;
}

function sendErrorMessage( messageId: string, error: unknown ): Promise< void > {
	return new Promise( ( resolve ) => {
		const errorResponse: ChildMessageRaw = {
			originalMessageId: messageId,
			topic: 'error',
			errorMessage: error instanceof Error ? error.message : String( error ),
			errorStack: error instanceof Error ? error.stack : undefined,
		};
		process.send!( errorResponse, () => {
			resolve();
		} );
	} );
}

const abortControllers: Record< string, AbortController > = {};

async function ipcMessageHandler( packet: unknown ) {
	const messageResult = managerMessageSchema.safeParse( packet );

	if ( ! messageResult.success ) {
		errorToConsole( 'Invalid message received:', messageResult.error );

		const minimalMessageSchema = z.object( { id: z.string() } );
		const minimalMessage = minimalMessageSchema.safeParse( packet );
		if ( minimalMessage.success ) {
			await sendErrorMessage( minimalMessage.data.id, messageResult.error );
		}
		return;
	}

	const validMessage = messageResult.data;
	if ( validMessage.topic !== 'abort' ) {
		abortControllers[ validMessage.messageId ] = new AbortController();
	}
	const abortController = abortControllers[ validMessage.messageId ];

	logToConsole( `Received ${ validMessage.topic } message` );

	try {
		let result: unknown;

		switch ( validMessage.topic ) {
			case 'abort':
				abortController?.abort();
				return;
			case 'start-server':
				// Track in-flight startup operations so concurrent messages cannot spawn two PHP servers.
				if ( ! startingPromise ) {
					startingMessageId = validMessage.messageId;
					startingPromise = startServer( validMessage.data.config, abortController.signal ).finally(
						() => {
							startingPromise = null;
							startingMessageId = null;
						}
					);
				}
				result = await startingPromise;
				break;
			case 'stop-server':
				result = await stopServer();
				break;
			case 'set-up-site': {
				const blueprintConfig = validMessage.data.config;
				const blueprintPhpVersion = resolveSupportedPhpVersion( blueprintConfig.phpVersion ?? '' );
				const blueprint = blueprintConfig.blueprint;
				const setUpSignal = abortController.signal;
				void scanWordPressFiles( blueprintConfig.sitePath, blueprintPhpVersion, setUpSignal );
				await preinstallingBlueprintPackages( blueprintConfig, blueprint, setUpSignal, async () => {
					await ensureWpConfig(
						blueprintConfig.sitePath,
						blueprintPhpVersion,
						setUpSignal,
						blueprintConfig
					);
					await writeStudioMuPlugins(
						blueprintConfig.sitePath,
						blueprintConfig.isWpAutoUpdating,
						blueprintConfig.siteId
					);
					await installWordPress(
						blueprintConfig,
						blueprintPhpVersion,
						setUpSignal,
						FINISH_INSTALL_PATH,
						logToConsole
					);
				} );
				if ( ! blueprint ) {
					break;
				}
				// Sequential queue: each message waits for the previous to settle before
				// running its own blueprint. Distinct configs are not coalesced.
				const next = blueprintQueue
					.catch( () => {} )
					.then( () =>
						runBlueprint( blueprintConfig, blueprint, blueprintPhpVersion, abortController.signal )
					);
				blueprintQueue = next;
				result = await next;
				break;
			}
			default:
				throw new Error( `Unknown message.` );
		}

		const response: ChildMessageRaw = {
			originalMessageId: validMessage.messageId,
			topic: 'result',
			result,
		};
		process.send!( response );

		// If the `stopServer` function ran successfully, the last open handle should be the IPC channel.
		// Disconnect so that the process can exit cleanly.
		if ( validMessage.topic === 'stop-server' && result === StopServerResult.OK ) {
			process.disconnect();
		}
	} catch ( error ) {
		errorToConsole( `Error handling message ${ validMessage.topic }:`, error );
		await sendErrorMessage( validMessage.messageId, error );
		errorToConsole( 'Killing process because of', error );
		process.exit( 1 );
	} finally {
		delete abortControllers[ validMessage.messageId ];
	}
}

function killPhpProcess(): void {
	try {
		phpProxyServer?.forEach( ( server ) => server.close() );
	} catch {
		// Best effort - nothing useful to do if this fails.
	}
	phpProxyServer = null;

	// Reap every PHP process we've spawned, not just the promoted servers in
	// the pool — that misses workers still mid-startup and in-flight
	// command subprocesses (install, blueprint), which would otherwise be orphaned.
	killAllLivePhpProcesses();

	phpWorkerPool = null;
}

function shutdownOnSignal( signal: NodeJS.Signals ): void {
	logToConsole( `Received ${ signal }, shutting down` );
	killPhpProcess();
	// Follow the Unix convention of `128 + signum` so the exit code reflects the signal.
	const signum = os.constants.signals[ signal ] ?? 0;
	process.exit( 128 + signum );
}

// If this node process is going down (normal exit or IPC disconnect), make sure PHP goes with it.
process.on( 'exit', killPhpProcess );
process.on( 'disconnect', () => {
	logToConsole( 'IPC channel disconnected, shutting down' );
	killPhpProcess();
	// Without an explicit exit, the wrapper would linger until the event loop drains,
	// which delays the daemon's stop sequence and risks the force-kill timer firing.
	process.exit( 0 );
} );

// Without explicit signal handlers, the process is terminated abruptly and the 'exit' event
// does not fire — leaving the PHP child orphaned. These handlers ensure cleanup runs.
process.on( 'SIGTERM', shutdownOnSignal );
process.on( 'SIGINT', shutdownOnSignal );

if ( process.send ) {
	process.on( 'message', ipcMessageHandler );
	process.send( { topic: 'ready' } );
} else {
	throw new Error( 'process.send is not available' );
}
