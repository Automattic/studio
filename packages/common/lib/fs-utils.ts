import fs, { promises as fsPromises } from 'fs';
import path from 'path';
import ignore, { Ignore } from 'ignore';
import { DEPLOY_IGNORE_DEFAULTS } from './deploy-ignore-defaults';
import { isErrnoException } from './is-errno-exception';

/**
 * Calculates the total size of a directory by recursively traversing its contents.
 * Uses the provided deploy-ignore filter to determine which files to exclude,
 * or falls back to a default filter seeded with DEPLOY_IGNORE_DEFAULTS.
 *
 * @param directoryPath - The path to the directory to calculate the size of
 * @param deployIgnore - Optional Ignore instance from createDeployIgnoreFilter
 * @param pathPrefix - Optional prefix for relative paths when matching against deployIgnore
 *                     (e.g., 'wp-content' when scanning the wp-content directory)
 * @returns A promise that resolves to the total size in bytes
 */
export function calculateDirectorySizeForArchive(
	directoryPath: string,
	deployIgnore?: Ignore,
	pathPrefix?: string
): Promise< number > {
	const ig = deployIgnore ?? ignore().add( DEPLOY_IGNORE_DEFAULTS );

	return new Promise( ( resolve, reject ) => {
		let totalSize = 0;

		// Follows symlinked directories, like the archive does. `ancestors` (the
		// real paths above `dirPath`) stops a link back to one from looping.
		async function calculateSize( dirPath: string, ancestors: string[] = [] ): Promise< void > {
			const realPath = await fsPromises.realpath( dirPath );
			if ( ancestors.includes( realPath ) ) {
				return;
			}
			try {
				const files = await fsPromises.readdir( dirPath, { withFileTypes: true } );

				await Promise.all(
					files.map( async ( file ) => {
						const filePath = path.join( dirPath, file.name );
						const fileRelativeToRoot = path.relative( directoryPath, filePath );
						const ignorePath = pathPrefix
							? path.join( pathPrefix, fileRelativeToRoot )
							: fileRelativeToRoot;
						try {
							if ( ig.ignores( ignorePath ) ) {
								return;
							}
							const stats = await fsPromises.stat( filePath );
							if ( stats.isDirectory() ) {
								await calculateSize( filePath, [ ...ancestors, realPath ] );
							} else {
								totalSize += stats.size;
							}
						} catch ( error ) {
							// Dangling symlink or unreadable entry. Skip it (uncounted)
							// rather than failing the size calculation.
							console.warn( `Skipping ${ filePath }: ${ error }` );
						}
					} )
				);
			} catch ( error ) {
				throw new Error( `Failed to read directory ${ dirPath }: ${ error }` );
			}
		}

		calculateSize( directoryPath )
			.then( () => resolve( totalSize ) )
			.catch( reject );
	} );
}

export function isWordPressDirectory( projectPath: string ): boolean {
	return (
		fs.existsSync( path.join( projectPath, 'wp-content' ) ) &&
		fs.existsSync( path.join( projectPath, 'wp-includes' ) ) &&
		fs.existsSync( path.join( projectPath, 'wp-load.php' ) )
	);
}

// Resolve `candidate` under `root`, returning the normalized path when it is `root`
// or a descendant, or `null` when it escapes (e.g. via `../`). Callers with
// untrusted input must use the returned value for filesystem access, not the raw input.
export function confineToRoot( root: string, candidate: string ): string | null {
	const resolvedRoot = path.resolve( root );
	const resolvedCandidate = path.resolve( resolvedRoot, candidate );
	// Two checks rather than one `||`, which CodeQL doesn't recognize as confining the path.
	if ( resolvedCandidate === resolvedRoot ) {
		return resolvedRoot;
	}
	if ( resolvedCandidate.startsWith( resolvedRoot + path.sep ) ) {
		return resolvedCandidate;
	}
	return null;
}

// Compare paths, preferring inode comparison when both paths exist on disk.
// `fs.Stats.dev` signifies the device ID, and `fs.Stats.ino` signifies the inode number
// that uniquely identifies the file or directory. This approach respects the current file
// system's case sensitivity.
// Falls back to string comparison when either path doesn't exist (e.g., deleted directories).
export function arePathsEqual( path1: string, path2: string ) {
	try {
		const stats1 = fs.statSync( path.resolve( path1 ) );
		const stats2 = fs.statSync( path.resolve( path2 ) );

		return stats1.ino === stats2.ino && stats1.dev === stats2.dev;
	} catch ( error ) {
		return path.resolve( path1 ) === path.resolve( path2 );
	}
}

export async function pathExists( path: string ): Promise< boolean > {
	try {
		await fsPromises.access( path );
		return true;
	} catch ( err: unknown ) {
		if ( isErrnoException( err ) && err.code === 'ENOENT' ) {
			return false;
		}
		throw err;
	}
}

async function isSameFile( source: string, destination: string ): Promise< boolean > {
	try {
		const [ from, to ] = await Promise.all( [
			fsPromises.stat( source ),
			fsPromises.stat( destination ),
		] );
		// Setting a file's time can lose the fraction of a millisecond.
		return from.size === to.size && Math.abs( from.mtimeMs - to.mtimeMs ) < 1;
	} catch {
		return false;
	}
}

// The source may be mutated while copying (e.g. duplicating a running site whose
// SQLite journal and cache files come and go), so entries that disappear between
// enumeration and copy are skipped rather than failing the whole copy. A missing
// top-level source still throws.
// `skipCopied` continues an earlier copy: files with the same size and time are left alone.
export async function recursiveCopyDirectory(
	source: string,
	destination: string,
	options: { skipCopied?: boolean } = {}
): Promise< void > {
	const entries = await fsPromises.readdir( source, { withFileTypes: true } );

	await fsPromises.mkdir( destination, { recursive: true } );

	await Promise.all(
		entries.map( async ( entry ) => {
			const sourcePath = path.join( source, entry.name );
			const destinationPath = path.join( destination, entry.name );

			try {
				if ( entry.isDirectory() ) {
					await recursiveCopyDirectory( sourcePath, destinationPath, options );
				} else if ( entry.isFile() ) {
					if ( options.skipCopied && ( await isSameFile( sourcePath, destinationPath ) ) ) {
						return;
					}
					await fsPromises.cp( sourcePath, destinationPath, {
						mode: fs.constants.COPYFILE_FICLONE,
						preserveTimestamps: true,
					} );
				}
			} catch ( error ) {
				if ( isErrnoException( error ) && error.code === 'ENOENT' ) {
					return;
				}
				throw error;
			}
		} )
	);
}

export async function isEmptyDir( directory: string ): Promise< boolean > {
	const stats = await fsPromises.stat( directory );
	if ( ! stats.isDirectory() ) {
		return false;
	}
	const files = await fsPromises.readdir( directory );
	return files.length === 0;
}

const LOG_TAIL_BYTES = 64 * 1024;

function nonEmptyLines( content: string ): string[] {
	return content.split( '\n' ).filter( ( line ) => line.trim() );
}

function readLogTail( file: number, maxLines: number ): string[] | undefined {
	const { size } = fs.fstatSync( file );
	if ( size <= LOG_TAIL_BYTES || maxLines < 1 ) {
		return undefined;
	}

	const tail = Buffer.alloc( LOG_TAIL_BYTES );
	if ( fs.readSync( file, tail, 0, tail.length, size - tail.length ) !== tail.length ) {
		return undefined;
	}

	// The buffer may start partway through a line or a UTF-8 character.
	const firstBreak = tail.indexOf( '\n' );
	if ( firstBreak === -1 ) {
		return undefined;
	}
	const lines = nonEmptyLines( tail.toString( 'utf8', firstBreak + 1 ) );
	return lines.length >= maxLines ? lines : undefined;
}

export function readLastLines( filePath: string, maxLines: number ): string[] | undefined {
	try {
		const file = fs.openSync( filePath, 'r' );
		try {
			const lines =
				readLogTail( file, maxLines ) ?? nonEmptyLines( fs.readFileSync( file, 'utf8' ) );
			return lines.slice( -maxLines );
		} finally {
			fs.closeSync( file );
		}
	} catch {
		return undefined;
	}
}
