import { promises as fsPromises } from 'fs';
import path from 'path';
import ignore, { Ignore } from 'ignore';
import { DEPLOY_IGNORE_DEFAULTS } from './deploy-ignore-defaults';

const DEPLOY_IGNORE_FILENAME = '.deployignore';

// Makes the patterns of a nested file match from the site root, as git reads a nested
// `.gitignore`: anchored to its folder if they hold a slash before their end, at any depth below.
function scopePatterns( content: string, directory: string ): string[] {
	return content
		.split( /\r?\n/ )
		.filter( ( line ) => line.trim() && ! line.startsWith( '#' ) )
		.map( ( line ) => {
			const negation = line.startsWith( '!' ) ? '!' : '';
			const pattern = line.slice( negation.length );
			const anchored = pattern.replace( /\/$/, '' ).includes( '/' );
			return `${ negation }${ directory }/${
				anchored ? pattern.replace( /^\//, '' ) : `**/${ pattern }`
			}`;
		} );
}

/**
 * Creates an Ignore instance seeded with the given base patterns and the `.deployignore` files at
 * the site root and in the folders of `wp-content`. As with `.gitignore`, a nested file's patterns
 * are relative to its folder and win over the files above it.
 *
 * @param rootPath - The site root directory to look for .deployignore in
 * @param basePatterns - Patterns to pre-seed the ignore filter with (defaults to DEPLOY_IGNORE_DEFAULTS)
 */
export async function createDeployIgnoreFilter(
	rootPath: string,
	basePatterns: string[] = DEPLOY_IGNORE_DEFAULTS
): Promise< Ignore > {
	const ig = ignore().add( basePatterns );

	const { glob } = await import( 'glob' );
	const files = await glob(
		[ DEPLOY_IGNORE_FILENAME, `wp-content/**/${ DEPLOY_IGNORE_FILENAME }` ],
		{
			cwd: rootPath,
			dot: true,
			follow: true,
			posix: true,
			ignore: [ '**/node_modules/**', '**/.git/**' ],
		}
	);
	// Shorter paths first, so that a file's patterns come after those of the files above it.
	for ( const file of files.sort( ( a, b ) => a.length - b.length ) ) {
		const content = await fsPromises.readFile( path.join( rootPath, file ), 'utf-8' );
		const directory = path.posix.dirname( file );
		ig.add( directory === '.' ? content : scopePatterns( content, directory ) );
	}

	return ig;
}
