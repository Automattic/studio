import { access, constants, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LiveSiteAccess } from '@studio/providers';

async function walk( folder: string, base = folder ): Promise< string[] > {
	const found: string[] = [];
	for ( const entry of await readdir( folder, { withFileTypes: true } ) ) {
		const file = path.join( folder, entry.name );
		if ( entry.isDirectory() ) {
			found.push( ...( await walk( file, base ) ) );
		} else {
			found.push( path.relative( base, file ).split( path.sep ).join( '/' ) );
		}
	}
	return found;
}

export const DISK_LIVE_SITE_PATH = '/srv/htdocs';

// A live site whose server is a folder on this computer, for the tools' tests. Its paths are the
// server's, POSIX whatever this computer's are.
export function createDiskLiveSite( root: string ): LiveSiteAccess {
	const onDisk = ( file: string ) =>
		path.join( root, path.posix.relative( DISK_LIVE_SITE_PATH, file ) );
	const type = async ( file: string ) => {
		const stats = await stat( onDisk( file ) ).catch( () => undefined );
		if ( ! stats ) {
			return undefined;
		}
		return stats.isDirectory() ? ( 'directory' as const ) : ( 'file' as const );
	};
	return {
		path: DISK_LIVE_SITE_PATH,
		url: 'https://example.wpcomstaging.com',
		drafts: `${ DISK_LIVE_SITE_PATH }/.drafts`,
		wpCli: async () => ( { exitCode: 0, stdout: '', stderr: '' } ),
		close: async () => undefined,
		files: {
			read: async ( file, write ) => {
				await access( onDisk( file ), write ? constants.W_OK : constants.R_OK );
				return readFile( onDisk( file ) );
			},
			write: async ( file, content ) => {
				await mkdir( path.dirname( onDisk( file ) ), { recursive: true } );
				await writeFile( onDisk( file ), content );
			},
			remove: ( file ) => rm( onDisk( file ), { force: true } ),
			mkdir: async ( folder ) => void ( await mkdir( onDisk( folder ), { recursive: true } ) ),
			type,
			list: ( folder ) => readdir( onDisk( folder ) ),
			glob: async ( pattern, folder, { limit } ) =>
				( await walk( onDisk( folder ) ) )
					.filter( ( file ) =>
						path.posix.matchesGlob(
							pattern.includes( '/' ) ? file : path.posix.basename( file ),
							pattern
						)
					)
					.sort()
					.slice( 0, limit ),
			grep: async ( { pattern, path: searched = '.', ignoreCase, limit } ) => {
				const folder = path.posix.resolve( DISK_LIVE_SITE_PATH, searched );
				const regex = new RegExp( pattern, ignoreCase ? 'i' : '' );
				const lines: string[] = [];
				for ( const name of await walk( onDisk( folder ) ) ) {
					const file = path.posix.join( folder, name );
					const text = await readFile( onDisk( file ), 'utf8' );
					text.split( '\n' ).forEach( ( line, index ) => {
						if ( regex.test( line ) ) {
							lines.push(
								`${ path.posix.relative( DISK_LIVE_SITE_PATH, file ) }:${ index + 1 }:${ line }`
							);
						}
					} );
				}
				return lines.slice( 0, limit ).join( '\n' );
			},
		},
	};
}
