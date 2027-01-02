import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import { promisify } from 'node:util';
import { spawn } from '@lydell/node-pty';
import { readConfig } from '@studio/common/lib/config/store';
import { isExperimentalFeatureEnabled } from '@studio/common/lib/experimental-features';
import { readTerminalLook, type LookSourceHost } from '@studio/common/lib/terminal/look';
import { readSitePath } from '@studio/common/sites/site-path';
import { sendIpcEventToRenderer } from 'src/ipc-utils';
import type { TerminalService } from '@studio/common/lib/terminal/terminal-service';
import type {
	AgentTerminals,
	TerminalInfo,
	TerminalLook,
	TerminalSnapshot,
} from '@studio/common/lib/terminal/types';
import type { IpcMainInvokeEvent } from 'electron';

/**
 * The Desktop app's terminals: the main process owns them, the window draws them, and the agent
 * works in them through `agentTerminals`. An experimental feature (`terminal`).
 */

let service: TerminalService | undefined;

// Loaded with the first terminal: the feature is off for most people, and it brings a terminal emulator.
const loadTerminals = () => import( '@studio/common/lib/terminal/terminal-service' );

async function getService(): Promise< TerminalService > {
	if ( ! isExperimentalFeatureEnabled( 'terminal' ) ) {
		throw new Error( 'The terminal is turned off.' );
	}
	const { createTerminalService, resolveShell } = await loadTerminals();
	service ??= createTerminalService( {
		spawn,
		shell: resolveShell( process.platform, process.env ),
		env: process.env,
		emit: ( event ) => void sendIpcEventToRenderer( 'terminal-event', event ),
		createId: randomUUID,
	} );
	return service;
}

async function sitePath( siteId: string ): Promise< string > {
	const path = await readSitePath( siteId );
	if ( ! path ) {
		throw new Error( 'This site is no longer in WordPress Studio.' );
	}
	return path;
}

// Whether agents the app starts get the terminal tools.
export function agentTerminalsEnabled(): boolean {
	return isExperimentalFeatureEnabled( 'terminal' );
}

export async function getAgentTerminals(): Promise< AgentTerminals > {
	const { createAgentTerminals } = await loadTerminals();
	return createAgentTerminals( await getService(), sitePath );
}

export function closeAllTerminals() {
	service?.dispose();
	service = undefined;
}

export async function openTerminal(
	_event: IpcMainInvokeEvent,
	siteId: string,
	size?: { cols: number; rows: number }
): Promise< TerminalInfo > {
	return ( await getService() ).open( {
		siteId,
		cwd: await sitePath( siteId ),
		openedBy: 'user',
		...size,
		awaitSize: ! size,
	} );
}

export function getTerminalSnapshot(
	_event: IpcMainInvokeEvent,
	id: string
): TerminalSnapshot | null {
	return service?.snapshot( id ) ?? null;
}

export function writeTerminal( _event: IpcMainInvokeEvent, id: string, data: string ): void {
	try {
		service?.write( id, data );
	} catch {
		// The terminal closed, or its process ended, while the key was on its way.
	}
}

export function resizeTerminal(
	_event: IpcMainInvokeEvent,
	id: string,
	cols: number,
	rows: number
): void {
	service?.resize( id, cols, rows );
}

export function closeTerminal( _event: IpcMainInvokeEvent, id: string ): void {
	service?.close( id );
}

// What a look source may read here: files, and macOS preferences.
const lookHost = (): LookSourceHost => ( {
	platform: process.platform,
	home: os.homedir(),
	env: process.env,
	readText: ( file ) => readFile( file, 'utf8' ).catch( () => undefined ),
	readBytes: ( file ) => readFile( file ).catch( () => undefined ),
	readPreference: async ( domain, key ) =>
		process.platform === 'darwin'
			? promisify( execFile )( 'defaults', [ 'read', domain, key ] ).then(
					( { stdout } ) => stdout,
					() => undefined
			  )
			: undefined,
} );

// The terminal tab looks like the person's own terminal app, where a look source can read that
// app's settings.
export async function getTerminalLook(
	_event: IpcMainInvokeEvent
): Promise< TerminalLook | null > {
	if ( ! isExperimentalFeatureEnabled( 'terminal' ) ) {
		return null;
	}
	// The stored choice, not its default: an app nobody chose must not come first.
	const preferred = await readConfig()
		.then( ( config ) => config.preferences.preferredTerminal )
		.catch( () => undefined );
	return readTerminalLook( lookHost(), typeof preferred === 'string' ? preferred : undefined );
}
