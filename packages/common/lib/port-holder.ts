import { execFile } from 'node:child_process';
import { readdir, readFile, readlink } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import sudo from '@vscode/sudo-prompt';
import { __, sprintf } from '@wordpress/i18n';

const execFilePromise = promisify( execFile );

// Ports 80 and 443 are only used by the custom domain proxy.
const PROXY_PORTS = [ 80, 443 ];

// `shortName` is the name without the script file, for a button.
export type PortHolder = { pid: number; name: string; shortName?: string; isStudioSite?: boolean };
export type PortConflict = {
	port: number;
	holder?: PortHolder;
	canChangeSitePort?: boolean;
	suggestedPort?: number;
};
// What a host answers in place of the started site, so the UI can offer to close the holder.
export type PortConflictResult = { error: string; portConflict: PortConflict };

// Windows itself, which listens for IIS and other services that share its web server.
const WINDOWS_SYSTEM_PID = 4;

const TERMINATE_GRACE_MS = 2000;
const POLL_INTERVAL_MS = 100;

async function run( command: string, args: string[] ): Promise< string > {
	try {
		const { stdout } = await execFilePromise( command, args, { windowsHide: true } );
		return stdout;
	} catch {
		// The tool is missing, or it found nothing and exited with an error code.
		return '';
	}
}

export function parseNetstatListener( output: string, port: number ): number | undefined {
	for ( const line of output.split( /\r?\n/ ) ) {
		const [ protocol, local, , state, pid ] = line.trim().split( /\s+/ );
		if ( protocol === 'TCP' && state === 'LISTENING' && local?.endsWith( `:${ port }` ) ) {
			return Number( pid ) || undefined;
		}
	}
	return undefined;
}

/** The inodes of the sockets that listen on `port`, from `/proc/net/tcp` and `tcp6`. */
export function parseProcNetListeners( table: string, port: number ): string[] {
	return table
		.split( '\n' )
		.map( ( line ) => line.trim().split( /\s+/ ) )
		.filter(
			( [ , local, , state ] ) => state === '0A' && parseInt( local.split( ':' )[ 1 ], 16 ) === port
		)
		.map( ( fields ) => fields[ 9 ] );
}

// Linux needs no tool for this: a container or a small install can lack both `lsof` and `ss`.
async function findLinuxListenerPid( port: number ): Promise< number | undefined > {
	const tables = await Promise.all(
		[ '/proc/net/tcp', '/proc/net/tcp6' ].map( ( file ) =>
			readFile( file, 'utf8' ).catch( () => '' )
		)
	);
	const sockets = tables
		.flatMap( ( table ) => parseProcNetListeners( table, port ) )
		.map( ( inode ) => `socket:[${ inode }]` );
	if ( ! sockets.length ) {
		return undefined;
	}
	const pids = ( await readdir( '/proc' ) )
		.map( Number )
		.filter( Boolean )
		.sort( ( a, b ) => a - b );
	for ( const pid of pids ) {
		// Another user's process doesn't let us read its files.
		const files = await readdir( `/proc/${ pid }/fd` ).catch( () => [] );
		for ( const file of files ) {
			const target = await readlink( `/proc/${ pid }/fd/${ file }` ).catch( () => '' );
			if ( sockets.includes( target ) ) {
				return pid;
			}
		}
	}
	return undefined;
}

async function findListenerPid( port: number ): Promise< number | undefined > {
	if ( process.platform === 'win32' ) {
		return parseNetstatListener( await run( 'netstat', [ '-ano', '-p', 'TCP' ] ), port );
	}
	if ( process.platform === 'linux' ) {
		return findLinuxListenerPid( port );
	}
	const lsof = await run( 'lsof', [ '-nP', `-iTCP:${ port }`, '-sTCP:LISTEN', '-t' ] );
	return Number( lsof.split( '\n' )[ 0 ] ) || undefined;
}

type ProcessInfo = { pid: number; parent: number; command: string };

export function parsePsLine( line: string ): ProcessInfo | undefined {
	const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec( line.trimEnd() );
	return match
		? { pid: Number( match[ 1 ] ), parent: Number( match[ 2 ] ), command: match[ 3 ] }
		: undefined;
}

async function readProcess( pid: number ): Promise< ProcessInfo | undefined > {
	return parsePsLine( await run( 'ps', [ '-p', String( pid ), '-o', 'pid=,ppid=,args=' ] ) );
}

// "nginx: worker process" and "nginx: master process" are one server.
const getProgram = ( command: string ) =>
	path.basename( command.split( /\s/ )[ 0 ] ).replace( /:$/, '' );

const getAppName = ( command: string ) => /([^/]+)\.app\//.exec( command )?.[ 1 ];

const MAX_ANCESTORS = 5;

// A parent that runs the same interpreter is another program, not the server's main process.
const INTERPRETERS = /^(node|bun|deno|php|python[\d.]*|ruby|java|electron)$/i;

const STUDIO_SITE_SERVER = 'php-server-child';

// "node server.js" says more than "node".
function getScriptName( command: string ): string | undefined {
	const script = command
		.split( /\s+/ )
		.slice( 1 )
		.find( ( argument ) => /^[^-].*\.\w+$/.test( argument ) );
	return script && path.basename( script );
}

/**
 * A server's workers share its socket, and closing a worker only makes the server start another:
 * the holder is the topmost process of the same program. Its name is the app it belongs to
 * ("Herd" for Herd's nginx) when it runs from an app bundle.
 */
export async function resolvePortHolder(
	listenerPid: number,
	read: ( pid: number ) => Promise< ProcessInfo | undefined > = readProcess
): Promise< PortHolder | undefined > {
	let holder = await read( listenerPid );
	if ( ! holder ) {
		return undefined;
	}
	const program = getProgram( holder.command );
	if ( holder.command.includes( STUDIO_SITE_SERVER ) ) {
		return { pid: holder.pid, name: __( 'Another WordPress Studio site' ), isStudioSite: true };
	}
	if ( INTERPRETERS.test( program ) ) {
		const appName = getAppName( holder.command );
		const script = getScriptName( holder.command );
		return appName || ! script
			? { pid: holder.pid, name: appName ?? program }
			: { pid: holder.pid, name: `${ program } (${ script })`, shortName: program };
	}
	let appName = getAppName( holder.command );
	for ( let depth = 0; depth < MAX_ANCESTORS && holder.parent > 1; depth++ ) {
		const parent = await read( holder.parent );
		if ( ! parent || getProgram( parent.command ) !== program ) {
			break;
		}
		holder = parent;
		appName ??= getAppName( parent.command );
	}
	return { pid: holder.pid, name: appName ?? program };
}

async function getWindowsProcessName( pid: number ): Promise< string | undefined > {
	const csv = await run( 'tasklist', [ '/FI', `PID eq ${ pid }`, '/FO', 'CSV', '/NH' ] );
	return /^"([^"]+)"/.exec( csv.trim() )?.[ 1 ]?.replace( /\.exe$/i, '' );
}

/**
 * The process that listens on `port`. Nothing when the port is free, or when the process belongs
 * to another user and the system hides it, or is Windows itself, which must never be closed.
 */
export async function findPortHolder( port: number ): Promise< PortHolder | undefined > {
	const pid = await findListenerPid( port );
	if ( ! pid ) {
		return undefined;
	}
	if ( process.platform === 'win32' ) {
		if ( pid === WINDOWS_SYSTEM_PID ) {
			return undefined;
		}
		const name = await getWindowsProcessName( pid );
		return name ? { pid, name } : undefined;
	}
	return resolvePortHolder( pid );
}

function isRunning( pid: number ): boolean {
	try {
		process.kill( pid, 0 );
		return true;
	} catch ( error ) {
		return ( error as NodeJS.ErrnoException ).code === 'EPERM';
	}
}

async function exited( pid: number, withinMs: number ): Promise< boolean > {
	for ( let waited = 0; waited < withinMs; waited += POLL_INTERVAL_MS ) {
		if ( ! isRunning( pid ) ) {
			return true;
		}
		await new Promise( ( resolve ) => setTimeout( resolve, POLL_INTERVAL_MS ) );
	}
	return ! isRunning( pid );
}

/**
 * Closes the app that holds a port a site needs: asks it to quit, then kills it, with an
 * administrator password prompt when the app runs as one. Refuses a
 * process that no longer holds the port, so a stale request can't close something else.
 */
export async function closePortHolder( port: number, pid: number ): Promise< void > {
	const holder = await findPortHolder( port );
	if ( ! holder ) {
		return;
	}
	if ( holder.pid !== pid ) {
		throw new Error(
			sprintf(
				/* translators: 1: app name, 2: port number */
				__( '%1$s is now using port %2$d. Try again.' ),
				holder.name,
				port
			)
		);
	}
	const cannotClose = () =>
		new Error(
			sprintf(
				/* translators: %s: app name */
				__( 'WordPress Studio can’t close %s. Quit it yourself and try again.' ),
				holder.name
			)
		);
	try {
		await closeProcess( pid );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code !== 'ESRCH' ) {
			// The app runs as an administrator: ask for the password and close it as one.
			await runAsAdmin( getAdminCloseCommand( pid ) ).catch( () => {
				throw cannotClose();
			} );
		}
	}
	await exited( pid, TERMINATE_GRACE_MS );
	// Some apps have a helper that starts their server again.
	if ( await findPortHolder( port ) ) {
		throw cannotClose();
	}
}

async function closeProcess( pid: number ): Promise< void > {
	if ( process.platform === 'win32' ) {
		await execFilePromise( 'taskkill', [ '/PID', String( pid ), '/T', '/F' ], {
			windowsHide: true,
		} );
		return;
	}
	process.kill( pid, 'SIGTERM' );
	if ( ! ( await exited( pid, TERMINATE_GRACE_MS ) ) ) {
		process.kill( pid, 'SIGKILL' );
	}
}

export function getAdminCloseCommand( pid: number, platform = process.platform ): string {
	if ( ! Number.isInteger( pid ) || pid <= 1 ) {
		throw new Error( `Invalid process: ${ pid }` );
	}
	return platform === 'win32'
		? `taskkill /PID ${ pid } /T /F`
		: `kill -TERM ${ pid } && sleep 2; kill -KILL ${ pid } 2>/dev/null; true`;
}

function runAsAdmin( command: string ): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		sudo.exec( command, { name: 'WordPress Studio' }, ( error ) =>
			error ? reject( error ) : resolve()
		);
	} );
}

// Windows refuses a port that another process holds exclusively, or that the system reserved, with
// EACCES rather than EADDRINUSE. Elsewhere EACCES means a missing privilege, not a conflict.
export function getConflictPort(
	errorMessage: string,
	platform: NodeJS.Platform = process.platform
): number | undefined {
	const pattern =
		platform === 'win32' ? /(?:EADDRINUSE|listen EACCES)\b.*:(\d+)\b/ : /EADDRINUSE\b.*:(\d+)\b/;
	return Number( pattern.exec( errorMessage )?.[ 1 ] ) || undefined;
}

export function getPortConflictMessage( { port, holder }: PortConflict ): string {
	const name = holder?.name ?? __( 'Another app' );
	if ( ! PROXY_PORTS.includes( port ) ) {
		/* translators: 1: app name, 2: port number */
		return sprintf(
			__( '%1$s is using port %2$d, which this site needs. Quit it and try again' ),
			name,
			port
		);
	}
	return sprintf(
		/* translators: 1: app name, 2: port number, 80 or 443 */
		__(
			'%1$s is using port %2$d, which Studio needs for custom domains. Quit it and try again, or turn off the custom domain to use localhost'
		),
		name,
		port
	);
}

/** The port conflict behind a failed start, with the app that holds the port. */
export async function findPortConflict(
	errorMessage: string
): Promise< PortConflict | undefined > {
	const port = getConflictPort( errorMessage );
	return port ? { port, holder: await findPortHolder( port ) } : undefined;
}
