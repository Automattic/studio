import http from 'http';
import { setTimeout as delay } from 'timers/promises';
import { PROXY_PROCESS_NAME } from '@studio/common/constants';
import { updateConfig } from '@studio/common/lib/config/store';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { watch as watchPaths, FSWatcher } from 'chokidar';

const WATCH_POLL_INTERVAL_MS = 2000;
const REBIND_ATTEMPTS = 5;
const REBIND_DELAY_MS = 300;

type RecoverySite = { id: string; port: number; path: string };
type ReadPm2Logs = ( siteId: string ) => { stdout?: string[]; stderr?: string[] };
type StartSite = () => Promise< unknown >;
type OnRecoveryStateChange = ( running: boolean ) => void | Promise< void >;

type PendingRetry = {
	controller: AbortController;
	closing: Promise< void >;
	binding?: Promise< void >;
};

const pendingRetries = new Map< string, PendingRetry >();

const activeRecoveries = new Map<
	string,
	{
		errorServer: http.Server;
		watcher: FSWatcher;
		debounceTimer?: ReturnType< typeof setTimeout >;
	}
>();

/**
 * Determines if an error from a site start failure is caused by user PHP code
 * (themes/plugins) rather than an infrastructure issue (port conflicts, aborted starts, etc.).
 *
 * Uses an exclusion list: known infrastructure errors return false, everything else
 * is treated as a PHP user error.
 */
export function isPhpUserError( error: unknown ): boolean {
	if ( ! ( error instanceof Error ) ) {
		return false;
	}

	const message = error.message;

	const isInfrastructureError =
		message.includes( 'EADDRINUSE' ) ||
		message.includes( 'Operation aborted' ) ||
		message.includes( PROXY_PROCESS_NAME );

	return ! isInfrastructureError;
}

/**
 * Extract the actual PHP error from PM2 log output.
 *
 * PHP errors can appear in HTML format like:
 *   <b>Fatal error</b>:  Uncaught Error: Call to undefined function foo() in /path/file.php:12
 */
export function parsePhpError( logContent: string ): string {
	const htmlFatalMatch = logContent.match(
		/<b>Fatal error<\/b>:\s*(.+?)(?:\s+in\s+\/wordpress\/(.+?:\d+)|$)/i
	);
	if ( htmlFatalMatch ) {
		const errorDetail = htmlFatalMatch[ 1 ].trim();
		const location = htmlFatalMatch[ 2 ] ? ` in ${ htmlFatalMatch[ 2 ] }` : '';
		return `Fatal error: ${ errorDetail }${ location }`;
	}

	const fatalMatch = logContent.match( /PHP Fatal error:\s*(.+)/i );
	if ( fatalMatch ) {
		return `PHP Fatal error: ${ fatalMatch[ 1 ].trim() }`;
	}

	const wpDieMatch = logContent.match( /<div class="wp-die-message"[^>]*>([\s\S]*?)<\/div>/ );
	if ( wpDieMatch ) {
		const textContent = wpDieMatch[ 1 ]
			.replace( /<[^>]+>/g, ' ' )
			.replace( /\s+/g, ' ' )
			.trim();
		if ( textContent ) {
			return `WordPress error: ${ textContent }`;
		}
	}

	return 'PHP error during startup';
}

function generateErrorPageHtml( errorMessage: string ): string {
	const escaped = errorMessage
		.replace( /&/g, '&amp;' )
		.replace( /</g, '&lt;' )
		.replace( />/g, '&gt;' );
	return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>PHP Error</title>
<style>html{background:#f1f1f1}body{background:#fff;border:1px solid #ccd0d4;color:#444;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:2em auto;padding:1em 2em;max-width:700px}h1{color:#d63638;font-size:1.3em}pre{background:#f6f7f7;border:1px solid #dcdcde;padding:1em;white-space:pre-wrap;word-wrap:break-word;font-size:13px}.info{background:#f0f6fc;border-left:4px solid #72aee6;padding:12px 16px;margin:1.5em 0}</style>
</head><body><h1>PHP Error Detected</h1><pre>${ escaped }</pre>
<div class="info"><p><strong>WordPress Studio is watching for file changes.</strong> Fix the PHP error, then refresh this page.</p></div></body></html>`;
}

/**
 * Start error recovery for a site with a PHP error.
 * Serves an error page on the site's port and watches for PHP file changes.
 * On file change, retries starting the site and reports whether recovery resumed if PHP still fails.
 */
export async function startErrorRecovery(
	site: RecoverySite,
	errorMessage: string,
	readPm2Logs: ReadPm2Logs,
	startSite: StartSite,
	onRecoveryStateChange?: OnRecoveryStateChange
): Promise< void > {
	await stopErrorRecovery( site.id );
	await serveErrorRecovery( site, errorMessage, readPm2Logs, startSite, onRecoveryStateChange );
}

async function rebindErrorRecovery(
	site: RecoverySite,
	serve: () => Promise< void >,
	signal: AbortSignal
): Promise< void > {
	for ( let attempt = 1; ; attempt++ ) {
		signal.throwIfAborted();
		try {
			await serve();
			return;
		} catch ( error ) {
			if (
				! isErrnoException( error ) ||
				error.code !== 'EADDRINUSE' ||
				attempt === REBIND_ATTEMPTS
			) {
				throw error;
			}
			console.log(
				`[PHP Recovery - ${ site.id }] Port ${ site.port } still in use; retrying recovery bind`
			);
			await delay( REBIND_DELAY_MS, undefined, { signal } );
		}
	}
}

async function retrySite(
	site: RecoverySite,
	readPm2Logs: ReadPm2Logs,
	startSite: StartSite,
	onRecoveryStateChange?: OnRecoveryStateChange
): Promise< void > {
	const { id, port } = site;
	const controller = new AbortController();
	const retry: PendingRetry = {
		controller,
		closing: closeRecovery( id ),
	};
	pendingRetries.set( id, retry );
	try {
		console.log( `[PHP Recovery - ${ id }] PHP file change detected, retrying...` );
		await retry.closing;
		if ( controller.signal.aborted ) {
			return;
		}
		try {
			await startSite();
			console.log( `[PHP Recovery - ${ id }] Site recovered successfully` );
			return;
		} catch {
			// PHP still fails; restore the error page and watcher unless recovery was stopped.
		}
		if ( controller.signal.aborted ) {
			return;
		}

		let running = false;
		try {
			const { stdout = [], stderr = [] } = readPm2Logs( id );
			const errorMessage = parsePhpError( [ ...stdout, ...stderr ].join( '\n' ) );
			retry.binding = rebindErrorRecovery(
				site,
				() =>
					serveErrorRecovery( site, errorMessage, readPm2Logs, startSite, onRecoveryStateChange ),
				controller.signal
			);
			await retry.binding;
			running = true;
		} catch ( error ) {
			if ( ! controller.signal.aborted ) {
				console.error(
					`[PHP Recovery - ${ id }] Failed to restart recovery on port ${ port }:`,
					error
				);
			}
		}
		if ( ! controller.signal.aborted ) {
			await onRecoveryStateChange?.( running );
		}
	} finally {
		if ( pendingRetries.get( id ) === retry ) {
			pendingRetries.delete( id );
		}
	}
}

async function serveErrorRecovery(
	site: RecoverySite,
	errorMessage: string,
	readPm2Logs: ReadPm2Logs,
	startSite: StartSite,
	onRecoveryStateChange?: OnRecoveryStateChange
): Promise< void > {
	const { id, port, path } = site;

	const errorServer = http.createServer( ( _req, res ) => {
		// Serve 200, not 500: this is Studio's own status page (the error is in the content), and the
		// thumbnail screenshot window rejects responses with status >= 500, which would keep a stale
		// capture instead of showing the error page.
		res.writeHead( 200, { 'Content-Type': 'text/html; charset=utf-8' } );
		res.end( generateErrorPageHtml( errorMessage ) );
	} );

	await new Promise< void >( ( resolve, reject ) => {
		errorServer.on( 'error', reject );
		errorServer.listen( port, () => resolve() );
	} );

	// chokidar instead of fs.watch({ recursive: true }), which is not reliably supported on Linux
	// (Studio ships a Linux build). chokidar v4+ dropped globs, so filter for `.php` on the path.
	// Polling is required: chokidar 5 has no FSEvents backend, and one fs.watch per file exhausts
	// the main process's descriptors on a large site, breaking all later spawns with EBADF.
	const watcher = watchPaths( path, {
		ignoreInitial: true,
		persistent: true,
		ignorePermissionErrors: true,
		usePolling: true,
		interval: WATCH_POLL_INTERVAL_MS,
		binaryInterval: WATCH_POLL_INTERVAL_MS,
		ignored: ( entryPath: string ) => /[\\/](node_modules|\.git)([\\/]|$)/.test( entryPath ),
	} );
	watcher.on( 'error', ( error ) => {
		console.error( `[PHP Recovery - ${ id }] File watcher error:`, error );
	} );
	watcher.on( 'all', ( _event, filename ) => {
		if ( ! filename.endsWith( '.php' ) ) {
			return;
		}

		const recovery = activeRecoveries.get( id );
		if ( recovery?.debounceTimer ) {
			clearTimeout( recovery.debounceTimer );
		}

		if ( recovery ) {
			recovery.debounceTimer = setTimeout( () => {
				void retrySite( site, readPm2Logs, startSite, onRecoveryStateChange ).catch( ( error ) =>
					console.error( `[PHP Recovery - ${ id }] File-change retry failed:`, error )
				);
			}, 500 );
		}
	} );

	activeRecoveries.set( id, { errorServer, watcher } );
	await updateConfig( ( config ) => {
		const site = config.sites.find( ( candidate ) => candidate.id === id );
		if ( site ) {
			site.recoveryError = errorMessage;
			site.recoveryOwner = 'desktop';
		}
	} ).catch( () => undefined );
}

/**
 * Stop error recovery for a site: close the error server and file watcher. Awaits the error
 * server close so the site's port is released before returning.
 */
export async function stopErrorRecovery( siteId: string ): Promise< void > {
	const retry = pendingRetries.get( siteId );
	if ( retry ) {
		retry.controller.abort();
		await retry.closing;
		// A bind already in flight may succeed. Wait for it before closing the server.
		await retry.binding?.catch( () => {} );
	}
	await closeRecovery( siteId );
}

async function closeRecovery( siteId: string ): Promise< void > {
	const recovery = activeRecoveries.get( siteId );
	if ( ! recovery ) {
		return;
	}

	activeRecoveries.delete( siteId );
	if ( recovery.debounceTimer ) {
		clearTimeout( recovery.debounceTimer );
	}
	try {
		await recovery.watcher.close();
	} finally {
		await new Promise< void >( ( resolve ) => recovery.errorServer.close( () => resolve() ) );
		await updateConfig( ( config ) => {
			const site = config.sites.find( ( candidate ) => candidate.id === siteId );
			if ( site?.recoveryOwner === 'desktop' ) {
				delete site.recoveryError;
				delete site.recoveryOwner;
			}
		} ).catch( () => undefined );
	}
}

/**
 * Check if a site is currently in error recovery mode. The CLI reports such a site stopped, but
 * it serves the error page on its port, so Studio shows it as running.
 */
export function isInErrorRecovery( siteId: string ): boolean {
	return activeRecoveries.has( siteId );
}
