/**
 * Recovery listener for a site whose WordPress bootstrap failed.
 *
 * Serves the parsed error on the site's public port and watches PHP files so a
 * later `studio start` can replace this process without a leftover listener.
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { watch as watchPaths } from 'chokidar';
import { generateErrorPageHtml } from '@studio/common/lib/php-error-recovery';

const WATCH_POLL_INTERVAL_MS = 2000;

const siteId = process.env.STUDIO_RECOVERY_SITE_ID;
const sitePath = process.env.STUDIO_RECOVERY_SITE_PATH;
const sitePort = Number( process.env.STUDIO_RECOVERY_SITE_PORT );
const errorMessage = process.env.STUDIO_RECOVERY_ERROR ?? 'WordPress failed to start';

if ( ! siteId || ! sitePath || ! Number.isInteger( sitePort ) || sitePort <= 0 ) {
	throw new Error( 'Recovery listener is missing the site id, path, or port.' );
}

const recoverySitePath = sitePath;
const recoverySitePort = sitePort;

let shuttingDown = false;
let retrying = false;
let debounceTimer: ReturnType< typeof setTimeout > | undefined;

const errorServer = http.createServer( ( _req, res ) => {
	res.writeHead( 200, { 'Content-Type': 'text/html; charset=utf-8' } );
	res.end( generateErrorPageHtml( errorMessage ) );
} );

const watcher = watchPaths( recoverySitePath, {
	ignoreInitial: true,
	persistent: true,
	ignorePermissionErrors: true,
	usePolling: true,
	interval: WATCH_POLL_INTERVAL_MS,
	binaryInterval: WATCH_POLL_INTERVAL_MS,
	ignored: ( entryPath: string ) => /[\\/](node_modules|\.git)([\\/]|$)/.test( entryPath ),
} );

async function closeListener(): Promise< void > {
	if ( debounceTimer ) {
		clearTimeout( debounceTimer );
	}
	await watcher.close();
	await new Promise< void >( ( resolve ) => {
		errorServer.close( () => resolve() );
	} );
}

function retryStart(): void {
	if ( shuttingDown || retrying ) {
		return;
	}
	retrying = true;
	// The retry stops this listener through the daemon, which terminates our whole
	// process group. Keep serving until the retry acquires the site's start lock.
	const cliMain = path.resolve( import.meta.dirname, 'main.mjs' );
	const child = spawn(
		process.execPath,
		[ cliMain, 'start', '--path', recoverySitePath, '--skip-browser', '--skip-log-details' ],
		{
			stdio: 'ignore',
			detached: true,
			windowsHide: true,
			env: { ...process.env, STUDIO_RECOVERY_RETRY_PID: String( process.pid ) },
		}
	);
	child.once( 'error', ( error ) => {
		retrying = false;
		console.error( error );
	} );
	child.once( 'exit', () => {
		retrying = false;
	} );
}

watcher.on( 'error', ( error ) => console.error( error ) );
watcher.on( 'all', ( _event, filename ) => {
	if ( ! filename.endsWith( '.php' ) || retrying || shuttingDown ) {
		return;
	}
	if ( debounceTimer ) {
		clearTimeout( debounceTimer );
	}
	debounceTimer = setTimeout( () => {
		retryStart();
	}, 500 );
} );

async function shutdown(): Promise< void > {
	if ( shuttingDown ) {
		return;
	}
	shuttingDown = true;
	await closeListener();
	process.exit( 0 );
}

process.on( 'SIGTERM', () => {
	void shutdown();
} );
process.on( 'SIGINT', () => {
	void shutdown();
} );
process.on( 'disconnect', () => {
	void shutdown();
} );

errorServer.once( 'error', ( error ) => {
	console.error( error );
	process.exit( 1 );
} );
errorServer.listen( recoverySitePort, '127.0.0.1', () => {
	process.send?.( { topic: 'ready' } );
} );
