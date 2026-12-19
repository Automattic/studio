import fs from 'fs';
import http from 'http';
import nodePath from 'path';
import { setTimeout as delay } from 'timers/promises';
import { PROXY_PROCESS_NAME } from '@studio/common/constants';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { watch as watchPaths } from 'chokidar';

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

interface PhpWatcher {
	close: () => Promise< void >;
}

interface Recovery {
	errorServer: http.Server;
	// Unset while the watcher is being set up.
	watcher?: PhpWatcher;
	debounceTimer?: ReturnType< typeof setTimeout >;
}

const activeRecoveries = new Map< string, Recovery >();

/**
 * Whether the error recovery watcher skips a folder, given relative to the site root.
 */
export function isIgnoredRecoveryFolder( relativePath: string ): boolean {
	// Folders that hold no PHP a user fixes: WordPress core (never edited in place), media, the
	// SQLite database, caches and update scratch space. On a large site they hold most of the files.
	const ignoredSiteFolders = [
		'wp-admin',
		'wp-includes',
		'wp-content/uploads',
		'wp-content/database',
		'wp-content/cache',
		'wp-content/upgrade',
		'wp-content/upgrade-temp-backup',
	];
	const ignoredFolderNames = new Set( [ 'node_modules', '.git' ] );

	const segments = relativePath
		.split( /[\\/]+/ )
		.filter( ( segment ) => segment && segment !== '.' );
	if ( segments.some( ( segment ) => ignoredFolderNames.has( segment ) ) ) {
		return true;
	}
	const joined = segments.join( '/' ).toLowerCase();
	return ignoredSiteFolders.some(
		( folder ) => joined === folder || joined.startsWith( `${ folder }/` )
	);
}

/**
 * Whether a change to a path, given relative to the site root, retries the site start.
 */
export function isRecoveryTrigger( relativePath: string ): boolean {
	return (
		relativePath.toLowerCase().endsWith( '.php' ) &&
		! isIgnoredRecoveryFolder( nodePath.dirname( relativePath ) )
	);
}

/**
 * Whether a path that no longer exists, given relative to the site root, may have been a folder.
 * A native watcher reports only the folder when it is removed or moved away, but it reports a
 * removed file the same way, and editors and Finder remove temporary and hidden files all the time.
 */
export function mayBeRemovedFolder( relativePath: string ): boolean {
	const pluginAndThemeFolders = new Set( [
		'wp-content/plugins',
		'wp-content/themes',
		'wp-content/mu-plugins',
	] );

	const segments = relativePath
		.split( /[\\/]+/ )
		.filter( ( segment ) => segment && segment !== '.' );
	const name = segments.pop();
	if ( ! name || name.startsWith( '.' ) ) {
		return false;
	}
	// Plugin and theme folders are often named after a version, such as `woocommerce.9.1.0`.
	return (
		pluginAndThemeFolders.has( segments.join( '/' ).toLowerCase() ) || ! nodePath.extname( name )
	);
}

/**
 * Finds the symlinked folders (junctions, on Windows) that a native recursive watcher on the site
 * folder can't see into, such as a Reprint pull's wp-content or a plugin linked in from elsewhere.
 * Looks only at the entries of the folders where links are common, not the whole site, and
 * returns each link's path relative to the site with the real folder it points to.
 */
async function findLinkedFolders(
	root: string
): Promise< { relativePath: string; target: string }[] > {
	const parents = [
		'',
		'wp-content',
		'wp-content/plugins',
		'wp-content/themes',
		'wp-content/mu-plugins',
	];
	const linked: { relativePath: string; target: string }[] = [];
	for ( const parent of parents ) {
		let entries: fs.Dirent[];
		try {
			entries = await fs.promises.readdir( nodePath.join( root, parent ), {
				withFileTypes: true,
			} );
		} catch {
			continue;
		}
		for ( const entry of entries ) {
			const relativePath = parent ? `${ parent }/${ entry.name }` : entry.name;
			if ( ! entry.isSymbolicLink() || isIgnoredRecoveryFolder( relativePath ) ) {
				continue;
			}
			try {
				const target = await fs.promises.realpath( nodePath.join( root, relativePath ) );
				if ( ( await fs.promises.stat( target ) ).isDirectory() ) {
					linked.push( { relativePath, target } );
				}
			} catch ( error ) {
				// A dangling link has nothing to watch.
				if ( ( error as NodeJS.ErrnoException ).code !== 'ENOENT' ) {
					console.error( `[PHP Recovery] Could not resolve ${ relativePath }:`, error );
				}
			}
		}
	}
	return linked;
}

/**
 * Watches with one native recursive watcher per tree (the site folder, plus each symlinked folder
 * in it), so waiting costs nothing however large the site is. Used on macOS and Windows.
 */
async function watchPhpNative( root: string, onChange: () => void ): Promise< PhpWatcher > {
	const watchers: fs.FSWatcher[] = [];
	const close = async () => {
		for ( const watcher of watchers ) {
			watcher.close();
		}
	};
	const watchTree = ( target: string, relativePrefix: string ) => {
		const watcher = fs.watch( target, { recursive: true }, ( event, filename ) => {
			if ( ! filename ) {
				onChange();
				return;
			}
			const relativePath = nodePath.join( relativePrefix, filename.toString() );
			if ( isRecoveryTrigger( relativePath ) ) {
				onChange();
				return;
			}
			if (
				event !== 'rename' ||
				isIgnoredRecoveryFolder( relativePath ) ||
				isIgnoredRecoveryFolder( nodePath.dirname( relativePath ) )
			) {
				return;
			}
			// Renaming, moving or removing a folder, the usual way to disable a broken plugin, is
			// reported as the folder alone, with no event for the PHP files in it.
			fs.promises.stat( nodePath.join( target, filename.toString() ) ).then(
				( stats ) => stats.isDirectory() && onChange(),
				() => mayBeRemovedFolder( relativePath ) && onChange()
			);
		} );
		watcher.on( 'error', ( error ) => {
			console.error( `[PHP Recovery] File watcher error on ${ target }:`, error );
		} );
		watchers.push( watcher );
	};

	// Without a watcher on the site folder nothing could trigger a retry, so that one must work.
	watchTree( root, '' );
	try {
		for ( const { relativePath, target } of await findLinkedFolders( root ) ) {
			try {
				watchTree( target, relativePath );
			} catch ( error ) {
				console.error( `[PHP Recovery] Could not watch ${ relativePath }:`, error );
			}
		}
	} catch ( error ) {
		await close();
		throw error;
	}

	return { close };
}

/**
 * Watches by polling, for Linux, where recursive fs.watch is not reliable. Polling avoids one
 * descriptor-backed watcher per file, which exhausts the main process's descriptors on a large
 * site and breaks all later spawns with EBADF. Only PHP files outside the ignored folders are
 * polled, so the cost follows the site's own PHP code rather than its media and core.
 */
function watchPhpPolling( root: string, onChange: () => void ): PhpWatcher {
	const watcher = watchPaths( root, {
		ignoreInitial: true,
		persistent: true,
		ignorePermissionErrors: true,
		usePolling: true,
		interval: WATCH_POLL_INTERVAL_MS,
		binaryInterval: WATCH_POLL_INTERVAL_MS,
		ignored: ( entryPath, stats ) => {
			const relativePath = nodePath.relative( root, entryPath );
			if ( stats?.isFile() ) {
				return ! isRecoveryTrigger( relativePath );
			}
			return relativePath !== '' && isIgnoredRecoveryFolder( relativePath );
		},
	} );
	watcher.on( 'error', ( error ) => {
		console.error( `[PHP Recovery] File watcher error on ${ root }:`, error );
	} );
	watcher.on( 'all', ( _event, filename ) => {
		if ( isRecoveryTrigger( nodePath.relative( root, filename ) ) ) {
			onChange();
		}
	} );
	return { close: () => watcher.close() };
}

/**
 * Calls `onChange` when a PHP file in the site changes, outside the folders that hold no user PHP.
 */
export async function watchPhpChanges(
	root: string,
	onChange: () => void,
	platform: NodeJS.Platform = process.platform
): Promise< PhpWatcher > {
	// chokidar 5 has no FSEvents backend, so it is used only where polling is the safe choice.
	if ( platform === 'darwin' || platform === 'win32' ) {
		return watchPhpNative( root, onChange );
	}
	return watchPhpPolling( root, onChange );
}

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

	// Registered before setup so that a stop or start arriving during it (which calls
	// `stopErrorRecovery`) cancels this recovery instead of missing it.
	const recovery: Recovery = { errorServer };
	activeRecoveries.set( id, recovery );
	const isStopped = () => activeRecoveries.get( id ) !== recovery;
	const closeErrorServer = () =>
		new Promise< void >( ( resolve ) => errorServer.close( () => resolve() ) );

	const onPhpChange = () => {
		if ( isStopped() ) {
			return;
		}

		if ( recovery.debounceTimer ) {
			clearTimeout( recovery.debounceTimer );
		}

		recovery.debounceTimer = setTimeout( () => {
			void retrySite( site, readPm2Logs, startSite, onRecoveryStateChange ).catch( ( error ) =>
				console.error( `[PHP Recovery - ${ id }] File-change retry failed:`, error )
			);
		}, 500 );
	};

	try {
		await new Promise< void >( ( resolve, reject ) => {
			errorServer.on( 'error', reject );
			// A stop can close the server before it emits `listening`, which it then never does.
			errorServer.once( 'close', () => resolve() );
			errorServer.listen( port, () => resolve() );
		} );
		if ( isStopped() ) {
			await closeErrorServer();
			return;
		}

		const watcher = await watchPhpChanges( path, onPhpChange );
		if ( isStopped() ) {
			await watcher.close();
			await closeErrorServer();
			return;
		}
		recovery.watcher = watcher;
	} catch ( error ) {
		if ( ! isStopped() ) {
			activeRecoveries.delete( id );
		}
		await closeErrorServer();
		throw error;
	}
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
		await recovery.watcher?.close();
	} finally {
		await new Promise< void >( ( resolve ) => recovery.errorServer.close( () => resolve() ) );
	}
}

/**
 * Check if a site is currently in error recovery mode. The CLI reports such a site stopped, but
 * it serves the error page on its port, so Studio shows it as running.
 */
export function isInErrorRecovery( siteId: string ): boolean {
	return activeRecoveries.has( siteId );
}
