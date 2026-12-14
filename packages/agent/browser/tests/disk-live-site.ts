import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LiveSiteAccess } from '@studio/providers';

async function walk( folder: string, base = folder ): Promise< string[] > {
	const found: string[] = [];
	for ( const entry of await readdir( folder, { withFileTypes: true } ) ) {
		const file = path.join( folder, entry.name );
		if ( entry.isDirectory() ) {
			found.push( ...( await walk( file, base ) ) );
		} else {
			found.push( path.relative( base, file ) );
		}
	}
	return found;
}

// A live site whose server is a folder on this computer, for the tools' tests.
export function createDiskLiveSite( root: string ): LiveSiteAccess {
	const type = async ( file: string ) => {
		const stats = await stat( file ).catch( () => undefined );
		if ( ! stats ) {
			return undefined;
		}
		return stats.isDirectory() ? ( 'directory' as const ) : ( 'file' as const );
	};
	return {
		path: root,
		url: 'https://example.wpcomstaging.com',
		drafts: path.join( root, '.drafts' ),
		wpCli: async () => ( { exitCode: 0, stdout: '', stderr: '' } ),
		close: async () => undefined,
		files: {
			read: ( file ) => readFile( file ),
			write: async ( file, content ) => {
				await mkdir( path.dirname( file ), { recursive: true } );
				await writeFile( file, content );
			},
			check: async ( file ) => {
				if ( ( await type( file ) ) !== 'file' ) {
					throw new Error( `ENOENT: no such file or directory, access '${ file }'` );
				}
			},
			mkdir: async ( folder ) => void ( await mkdir( folder, { recursive: true } ) ),
			type,
			list: ( folder ) => readdir( folder ),
			glob: async ( pattern, folder, { limit } ) =>
				( await walk( folder ) )
					.filter( ( file ) =>
						path.matchesGlob( pattern.includes( '/' ) ? file : path.basename( file ), pattern )
					)
					.sort()
					.slice( 0, limit ),
			grep: async ( { pattern, path: searched = '.', ignoreCase, limit } ) => {
				const target = path.resolve( root, searched );
				const regex = new RegExp( pattern, ignoreCase ? 'i' : '' );
				const lines: string[] = [];
				for ( const file of await walk( target ) ) {
					const text = await readFile( path.join( target, file ), 'utf8' );
					text.split( '\n' ).forEach( ( line, index ) => {
						if ( regex.test( line ) ) {
							lines.push(
								`${ path.relative( root, path.join( target, file ) ) }:${ index + 1 }:${ line }`
							);
						}
					} );
				}
				return lines.slice( 0, limit ).join( '\n' );
			},
		},
	};
}
