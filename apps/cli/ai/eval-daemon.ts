import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';

export async function startEvalDaemon() {
	// The IPC channel closes even on SIGKILL, without relying on PID polling.
	const child = spawn(
		process.execPath,
		[ path.join( import.meta.dirname, 'process-manager-daemon.mjs' ), '--eval-owned' ],
		{ detached: true, stdio: [ 'ignore', 'ignore', 'inherit', 'ipc' ], windowsHide: true }
	);
	const exited = once( child, 'exit' );
	const [ configDir ] = await Promise.race( [
		once( child, 'message' ),
		exited.then( () => {
			throw new Error( 'The eval daemon exited before it was ready' );
		} ),
	] );
	if ( typeof configDir !== 'string' ) {
		child.disconnect();
		await exited;
		throw new Error( 'The eval daemon did not provide its config directory' );
	}
	process.env.DEV_CONFIG_DIR = configDir;
	// Commands started by the eval must not start an unowned replacement.
	process.env.STUDIO_EVAL_DAEMON = '1';
	return async () => {
		if ( child.connected ) {
			child.disconnect();
		}
		const [ code ] = await exited;
		if ( code !== 0 ) {
			throw new Error( 'The eval daemon did not shut down cleanly' );
		}
	};
}
