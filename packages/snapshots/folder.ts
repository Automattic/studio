import fs from 'node:fs';
import path from 'node:path';

// A file changed this close to a listing, by its timestamps, could change again within the same
// timestamp (FAT keeps them to 2 s, Linux to a clock tick), so its fingerprint isn't kept and the
// next save reads it again.
const SETTLED_AFTER_MS = 2000;

export type Kind = 'file' | 'folder' | 'symlink';

// A path in the folder as it is now.
export interface Entry {
	path: string;
	kind: Kind;
	mode: number;
	target?: string;
	// A file's inode, size, mtime and ctime, equal to a fingerprint taken earlier while the file
	// hasn't changed since.
	fingerprint?: string;
	// The fingerprint when it's settled, so that a later save can trust it; null when it isn't.
	storable?: string | null;
}

export function isExcluded( relativePath: string, exclude: readonly string[] ): boolean {
	return exclude.some(
		( excluded ) => relativePath === excluded || relativePath.startsWith( `${ excluded }/` )
	);
}

// Whether the error says a path was deleted after it was listed, as SQLite deletes a database's
// write-ahead log when its last connection closes.
export function isVanished( error: unknown ): boolean {
	return ( error as NodeJS.ErrnoException )?.code === 'ENOENT';
}

// A path deleted while the folder is listed is left out, as if it had been deleted just before.
export function listFolder( root: string, exclude: readonly string[] ): Entry[] {
	const settledBefore = BigInt( Date.now() - SETTLED_AFTER_MS ) * BigInt( 1e6 );
	const entries: Entry[] = [];
	const visit = ( folder: string ) => {
		let names: string[];
		try {
			names = fs.readdirSync( path.join( root, folder ) );
		} catch ( error ) {
			if ( folder && isVanished( error ) ) {
				return;
			}
			throw error;
		}
		for ( const name of names ) {
			const relativePath = folder ? `${ folder }/${ name }` : name;
			if ( isExcluded( relativePath, exclude ) ) {
				continue;
			}
			const absolutePath = path.join( root, relativePath );
			let stat: fs.BigIntStats;
			try {
				stat = fs.lstatSync( absolutePath, { bigint: true } );
			} catch ( error ) {
				if ( isVanished( error ) ) {
					continue;
				}
				throw error;
			}
			const mode = Number( stat.mode ) & 0o7777;
			if ( stat.isSymbolicLink() ) {
				entries.push( {
					path: relativePath,
					kind: 'symlink',
					mode: 0,
					target: fs.readlinkSync( absolutePath ),
				} );
			} else if ( stat.isDirectory() ) {
				entries.push( { path: relativePath, kind: 'folder', mode } );
				visit( relativePath );
			} else if ( stat.isFile() ) {
				const fingerprint = `${ stat.ino }:${ stat.size }:${ stat.mtimeNs }:${ stat.ctimeNs }`;
				const settled = stat.mtimeNs < settledBefore && stat.ctimeNs < settledBefore;
				entries.push( {
					path: relativePath,
					kind: 'file',
					mode,
					fingerprint,
					storable: settled ? fingerprint : null,
				} );
			}
		}
	};
	visit( '' );
	return entries;
}
