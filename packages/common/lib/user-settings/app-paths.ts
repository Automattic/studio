import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { supportedEditorConfig, type SupportedEditor } from './editor';

// Resolve a command on $PATH (an executable regular file), used on Linux where
// editors/terminals live in many places (apt, snap, flatpak, ~/.local/bin…).
export function findOnPath( command: string ): string | null {
	const pathEntries = ( process.env.PATH ?? '' ).split( path.posix.delimiter ).filter( Boolean );
	for ( const dir of pathEntries ) {
		const candidate = path.posix.join( dir, command );
		try {
			if ( ! fs.statSync( candidate ).isFile() ) {
				continue;
			}
			fs.accessSync( candidate, fs.constants.X_OK );
			return candidate;
		} catch {
			continue;
		}
	}
	return null;
}

function expandWindowsEnv( pattern: string ): string {
	return pattern.replace( /%([^%]+)%/g, ( _match, name: string ) => process.env[ name ] ?? '' );
}

/**
 * The first of `patterns` that exists on Windows. `%VAR%` is expanded, and a `*`
 * matches the rest of one folder name, as in JetBrains' versioned install folders
 * (`JetBrains\PhpStorm*\bin\phpstorm64.exe`).
 */
export function findWindowsPath( patterns: string[] ): string | null {
	for ( const pattern of patterns.map( expandWindowsEnv ) ) {
		const star = pattern.indexOf( '*' );
		if ( star === -1 ) {
			if ( fs.existsSync( pattern ) ) {
				return pattern;
			}
			continue;
		}
		const parent = path.win32.dirname( pattern.slice( 0, star ) );
		const prefix = path.win32.basename( pattern.slice( 0, star ) ).toLowerCase();
		const rest = pattern.slice( star + 1 ).replace( /^[^\\]*/, '' );
		let entries: string[];
		try {
			entries = fs.readdirSync( parent );
		} catch {
			continue;
		}
		for ( const entry of entries ) {
			if ( entry.toLowerCase().startsWith( prefix ) ) {
				const candidate = path.win32.join( parent, entry, rest );
				if ( fs.existsSync( candidate ) ) {
					return candidate;
				}
			}
		}
	}
	return null;
}

// An editor's executable on Windows or Linux, or `null` when it isn't installed.
export function findEditorExecutable( editor: SupportedEditor ): string | null {
	const { winPaths, linuxCommands } = supportedEditorConfig[ editor ];
	if ( process.platform === 'win32' ) {
		return findWindowsPath( winPaths );
	}
	for ( const command of linuxCommands ) {
		const file = findOnPath( command );
		if ( file ) {
			return file;
		}
	}
	return null;
}

/**
 * Opens `paths` in the first of `bundleIds` installed on macOS: an app's release
 * channels and editions have their own IDs. Rejects with the last error when none is.
 */
export async function openInMacApp( bundleIds: string[], paths: string[] ): Promise< void > {
	const execFileAsync = promisify( execFile );
	let lastError: unknown = new Error( 'No app to open with' );
	for ( const bundleId of bundleIds ) {
		try {
			await execFileAsync( 'open', [ '-b', bundleId, ...paths ] );
			return;
		} catch ( error ) {
			lastError = error;
		}
	}
	throw lastError;
}

/**
 * Starts an app that keeps running after it opens, such as a terminal window,
 * detached from Studio: the call settles once it starts, and quitting Studio
 * doesn't close it.
 */
export function spawnDetached(
	file: string,
	args: string[],
	options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}
): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		const child = spawn( file, args, { ...options, detached: true, stdio: 'ignore' } );
		child.once( 'error', reject );
		child.once( 'spawn', () => {
			child.unref();
			resolve();
		} );
	} );
}
