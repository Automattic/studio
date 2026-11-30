import fs from 'fs';
import http from 'http';
import nodePath from 'path';
import { PROXY_PROCESS_NAME } from '@studio/common/constants';
import { watch as watchPaths } from 'chokidar';

const WATCH_POLL_INTERVAL_MS = 2000;

// Folders that hold no PHP a user fixes: WordPress core (never edited in place), media, the
// SQLite database, caches and update scratch space. On a large site they hold most of the files.
const IGNORED_SITE_FOLDERS = [
	'wp-admin',
	'wp-includes',
	'wp-content/uploads',
	'wp-content/database',
	'wp-content/cache',
	'wp-content/upgrade',
	'wp-content/upgrade-temp-backup',
];
const IGNORED_FOLDER_NAMES = new Set( [ 'node_modules', '.git' ] );

// Where wp-content, plugins and themes are commonly symlinked (a junction on Windows, as in a
// Reprint pull). Native recursive watchers don't follow links, so each gets a watcher of its own.
const LINKED_FOLDER_PARENTS = [
	'',
	'wp-content',
	'wp-content/plugins',
	'wp-content/themes',
	'wp-content/mu-plugins',
];

interface PhpWatcher {
	close: () => Promise< void >;
}

const activeRecoveries = new Map<
	string,
	{
		errorServer: http.Server;
		watcher: PhpWatcher;
		debounceTimer?: ReturnType< typeof setTimeout >;
	}
>();

/**
 * Whether the error recovery watcher skips a folder, given relative to the site root.
 */
export function isIgnoredRecoveryFolder( relativePath: string ): boolean {
	const segments = relativePath
		.split( /[\\/]+/ )
		.filter( ( segment ) => segment && segment !== '.' );
	if ( segments.some( ( segment ) => IGNORED_FOLDER_NAMES.has( segment ) ) ) {
		return true;
	}
	const joined = segments.join( '/' ).toLowerCase();
	return IGNORED_SITE_FOLDERS.some(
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

async function findLinkedFolders( root: string ): Promise< string[] > {
	const linked: string[] = [];
	for ( const parent of LINKED_FOLDER_PARENTS ) {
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
			if ( entry.isSymbolicLink() && ! isIgnoredRecoveryFolder( relativePath ) ) {
				linked.push( relativePath );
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
	const watchTree = ( target: string, relativePrefix: string ) => {
		try {
			const watcher = fs.watch( target, { recursive: true }, ( _event, filename ) => {
				if (
					filename &&
					isRecoveryTrigger( nodePath.join( relativePrefix, filename.toString() ) )
				) {
					onChange();
				}
			} );
			watcher.on( 'error', ( error ) => {
				console.error( `[PHP Recovery] File watcher error on ${ target }:`, error );
			} );
			watchers.push( watcher );
		} catch ( error ) {
			console.error( `[PHP Recovery] Could not watch ${ target }:`, error );
		}
	};

	watchTree( root, '' );
	for ( const relativePath of await findLinkedFolders( root ) ) {
		try {
			const target = await fs.promises.realpath( nodePath.join( root, relativePath ) );
			if ( ( await fs.promises.stat( target ) ).isDirectory() ) {
				watchTree( target, relativePath );
			}
		} catch {
			// A dangling link has nothing to watch.
		}
	}

	return {
		close: async () => {
			for ( const watcher of watchers ) {
				watcher.close();
			}
		},
	};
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
 * On file change, retries starting the site.
 */
export async function startErrorRecovery(
	site: { id: string; port: number; path: string },
	errorMessage: string,
	readPm2Logs: ( siteId: string ) => { stdout?: string[]; stderr?: string[] },
	startSite: () => Promise< unknown >
): Promise< void > {
	const { id, port, path } = site;

	await stopErrorRecovery( id );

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

	let retrying = false;
	const onPhpChange = () => {
		if ( retrying ) {
			return;
		}

		const recovery = activeRecoveries.get( id );
		if ( recovery?.debounceTimer ) {
			clearTimeout( recovery.debounceTimer );
		}

		if ( recovery ) {
			recovery.debounceTimer = setTimeout( () => {
				void ( async () => {
					retrying = true;
					console.log( `[PHP Recovery - ${ id }] PHP file change detected, retrying...` );
					// Tear down this recovery (frees the port, closes this watcher) before
					// attempting the real start.
					await stopErrorRecovery( id );
					try {
						await startSite();
						console.log( `[PHP Recovery - ${ id }] Site recovered successfully` );
					} catch {
						// Still failing - re-serve the error page with the latest error and keep watching.
						console.log( `[PHP Recovery - ${ id }] Retry failed, still watching...` );
						const pm2Logs = readPm2Logs( id );
						const logContent = [ ...( pm2Logs.stdout ?? [] ), ...( pm2Logs.stderr ?? [] ) ].join(
							'\n'
						);
						await startErrorRecovery( site, parsePhpError( logContent ), readPm2Logs, startSite );
					} finally {
						retrying = false;
					}
				} )();
			}, 500 );
		}
	};

	let watcher: PhpWatcher;
	try {
		watcher = await watchPhpChanges( path, onPhpChange );
	} catch ( error ) {
		await new Promise< void >( ( resolve ) => errorServer.close( () => resolve() ) );
		throw error;
	}

	activeRecoveries.set( id, { errorServer, watcher } );
}

/**
 * Stop error recovery for a site: close the error server and file watcher. Awaits the error
 * server close so the site's port is released before returning.
 */
export async function stopErrorRecovery( siteId: string ): Promise< void > {
	const recovery = activeRecoveries.get( siteId );
	if ( ! recovery ) {
		return;
	}

	activeRecoveries.delete( siteId );
	if ( recovery.debounceTimer ) {
		clearTimeout( recovery.debounceTimer );
	}
	await recovery.watcher.close();
	await new Promise< void >( ( resolve ) => recovery.errorServer.close( () => resolve() ) );
}

/**
 * Check if a site is currently in error recovery mode. The CLI reports such a site stopped, but
 * it serves the error page on its port, so Studio shows it as running.
 */
export function isInErrorRecovery( siteId: string ): boolean {
	return activeRecoveries.has( siteId );
}
