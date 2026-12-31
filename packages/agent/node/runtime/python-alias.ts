import { accessSync, constants, mkdtempSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BashSpawnHook } from '@earendil-works/pi-coding-agent';

function findOnPath( name: string, searchPath: string ): string | undefined {
	for ( const folder of searchPath.split( path.delimiter ) ) {
		if ( ! folder ) {
			continue;
		}
		const file = path.join( folder, name );
		try {
			accessSync( file, constants.X_OK );
			if ( statSync( file ).isFile() ) {
				return file;
			}
		} catch {
			// Not in this folder.
		}
	}
	return undefined;
}

const aliasFolders = new Map< string, string | undefined >();

function aliasFolderFor( searchPath: string ): string | undefined {
	if ( aliasFolders.has( searchPath ) ) {
		return aliasFolders.get( searchPath );
	}
	let folder: string | undefined;
	const python3 = findOnPath( 'python', searchPath )
		? undefined
		: findOnPath( 'python3', searchPath );
	if ( python3 ) {
		try {
			// A folder only this user can write: a shared one would let another user plant a `python`.
			const created = mkdtempSync( path.join( tmpdir(), 'studio-python-' ) );
			symlinkSync( python3, path.join( created, 'python' ) );
			process.once( 'exit', () => rmSync( created, { recursive: true, force: true } ) );
			folder = created;
		} catch {
			// Without the alias, `python` fails as it did before.
		}
	}
	aliasFolders.set( searchPath, folder );
	return folder;
}

/**
 * A Mac and most Linux systems have `python3` and no `python`, which some models call first and
 * lose a step on. Where that is so, this adds a last PATH folder that holds `python` as a link to
 * `python3`. A `python` the user installs comes earlier on the PATH and still wins.
 */
export function withPythonAlias( env: NodeJS.ProcessEnv ): NodeJS.ProcessEnv {
	const searchPath = env.PATH;
	if ( process.platform === 'win32' || ! searchPath ) {
		return env;
	}
	const folder = aliasFolderFor( searchPath );
	return folder ? { ...env, PATH: `${ searchPath }${ path.delimiter }${ folder }` } : env;
}

export const aliasPythonInShell: BashSpawnHook = ( context ) => ( {
	...context,
	env: withPythonAlias( context.env ),
} );
