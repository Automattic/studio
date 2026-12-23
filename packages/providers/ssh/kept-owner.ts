import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeKeepersSync } from './keeper';

// Names the process that owns the connections a process keeps. The processes it starts inherit it,
// so the turns of its chats share their connections.
const OWNER_ENV = 'STUDIO_SSH_OWNER';

// Windows gives each user a temporary folder of their own.
export function keptConnectionsFolderPath(): string {
	return process.platform === 'win32'
		? path.join( os.tmpdir(), 'studio-ssh' )
		: path.join( os.tmpdir(), `studio-ssh-${ os.userInfo().uid }` );
}

export function keptConnectionOwner(): string {
	return process.env[ OWNER_ENV ] ?? process.pid.toString( 36 );
}

// Closes the connections the owner of this process keeps. Synchronous, so it can run as the
// process exits.
export function closeKeptSshConnections(): void {
	const folder = keptConnectionsFolderPath();
	const prefix = `${ keptConnectionOwner() }-`;
	let names: string[];
	try {
		names = readdirSync( folder ).filter( ( name ) => name.startsWith( prefix ) );
	} catch {
		return;
	}
	closeKeepersSync(
		names
			.filter( ( name ) => name.endsWith( '.json' ) )
			.map( ( name ) => path.join( folder, name ) )
	);
	if ( process.platform === 'win32' ) {
		return;
	}
	for ( const name of names ) {
		if ( ! name.endsWith( '.lock' ) && ! name.endsWith( '.json' ) ) {
			spawnSync(
				'ssh',
				[ '-O', 'exit', '-o', `ControlPath=${ path.join( folder, name ) }`, '--', 'studio' ],
				{ stdio: 'ignore', timeout: 5_000 }
			);
		}
	}
}

/**
 * Makes this process the owner of the connections that it and the processes it starts keep, and
 * closes them when it exits or a signal stops it. Does nothing in a process that a Studio process
 * started, whose connections belong to that one.
 */
export function ownKeptSshConnections(): void {
	if ( process.env[ OWNER_ENV ] ) {
		return;
	}
	process.env[ OWNER_ENV ] = keptConnectionOwner();
	process.once( 'exit', closeKeptSshConnections );
	for ( const signal of [ 'SIGINT', 'SIGTERM', 'SIGHUP' ] as const ) {
		// A process that handles the signal itself exits, which closes them. Otherwise, stop the
		// process as the signal would have, which skips `exit`.
		process.on( signal, function onSignal() {
			if ( process.listenerCount( signal ) === 1 ) {
				closeKeptSshConnections();
				process.removeListener( signal, onSignal );
				process.kill( process.pid, signal );
			}
		} );
	}
}
