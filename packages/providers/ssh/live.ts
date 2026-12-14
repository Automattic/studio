import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { __, sprintf } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { inSite, openSsh, shellQuote, studioBase, uploadWpCli, type SshConnection } from './shell';
import type { LiveSiteAccess, LiveSiteFiles } from '../types';

/*
 * The agent changes an SSH site live with Studio's WP-CLI and the site's files, over one connection
 * for the turn. WordPress itself is read-only, since updates replace it, and wp-config.php with it.
 */

const posix = path.posix;

// The agent's file tools resolve paths with this computer's `path`, which makes `/var/www` into
// `C:\var\www` on Windows.
export function serverPath( file: string ): string {
	return posix.normalize( file.replace( /\\/g, '/' ).replace( /^[A-Za-z]:(?=\/)/, '' ) );
}

function isInside( folder: string, file: string ): boolean {
	const relative = posix.relative( folder, file );
	return ! relative.startsWith( '..' ) && ! posix.isAbsolute( relative );
}

// WordPress's own files, which its updates replace, and its config.
/** `a.{b,c{d,e}}` as `a.b`, `a.cd`, `a.ce`. */
export function expandBraces( glob: string ): string[] {
	const open = glob.indexOf( '{' );
	if ( open < 0 ) {
		return [ glob ];
	}
	let depth = 0;
	let close = -1;
	const cuts = [ open ];
	for ( let index = open; index < glob.length && close < 0; index++ ) {
		if ( glob[ index ] === '{' ) {
			depth++;
		} else if ( glob[ index ] === '}' && --depth === 0 ) {
			close = index;
		} else if ( glob[ index ] === ',' && depth === 1 ) {
			cuts.push( index );
		}
	}
	if ( close < 0 ) {
		return [ glob ];
	}
	cuts.push( close );
	const head = glob.slice( 0, open );
	const tails = expandBraces( glob.slice( close + 1 ) );
	return cuts
		.slice( 1 )
		.flatMap( ( end, index ) =>
			expandBraces( glob.slice( cuts[ index ] + 1, end ) ).flatMap( ( middle ) =>
				tails.map( ( tail ) => head + middle + tail )
			)
		);
}

export function isCoreFile( root: string, file: string ): boolean {
	const relative = posix.relative( root, file );
	return (
		/^(wp-admin|wp-includes)(\/|$)/.test( relative ) ||
		/^(wp-[^/]*\.php|index\.php|xmlrpc\.php)$/.test( relative )
	);
}

const GLOB_LIMIT = 50000;

// Folders searches skip. `.studio-sync` is WordPress Studio's own, with WP-CLI and push backups, which
// some hosts, such as WP Engine, keep in the site's folder.
const SKIPPED_FOLDERS = [ '.git', 'node_modules', '.studio-sync' ];

export async function openLiveSite( site: SshConnection, url: string ): Promise< LiveSiteAccess > {
	const ssh = await openSsh( site );
	try {
		const wpCli = await uploadWpCli( ssh, site );
		const output = await ssh.run( `set -e
${ studioBase( site.path ) }
mkdir -p "$base/.studio-sync/drafts"
printf '%s\\n' "$base/.studio-sync/drafts"` );
		const drafts = output.trim().split( '\n' ).pop()!;
		return createLiveSite( site, url, ssh, wpCli, drafts );
	} catch ( error ) {
		await ssh.close();
		throw error;
	}
}

function createLiveSite(
	site: SshConnection,
	url: string,
	ssh: Awaited< ReturnType< typeof openSsh > >,
	wpCli: string,
	drafts: string
): LiveSiteAccess {
	const root = posix.normalize( site.path );
	// A folder's entries, read by `list`, which `type` answers from: Ls asks for each one.
	const types = new Map< string, 'file' | 'directory' >();
	const resolve = ( file: string, write = false ): string => {
		const target = posix.resolve( root, serverPath( file ) );
		if ( ! isInside( root, target ) && ! isInside( drafts, target ) ) {
			throw new RemoteSiteError(
				sprintf(
					// translators: 1: a path on a server, 2: the site's folder, 3: the drafts folder
					__( '%1$s is outside the site’s folder (%2$s) and the drafts folder (%3$s).' ),
					target,
					root,
					drafts
				),
				'ssh_live_path'
			);
		}
		if ( write && isCoreFile( root, target ) ) {
			throw new RemoteSiteError(
				sprintf(
					// translators: %s: a path on a server
					__(
						'%s is part of WordPress itself or its config, which Studio doesn’t change on a live site: WordPress updates replace these files.'
					),
					target
				),
				'ssh_live_core'
			);
		}
		return target;
	};

	const files: LiveSiteFiles = {
		read: async ( file ) => {
			const chunks: Uint8Array[] = [];
			await ssh.run( `cat -- ${ shellQuote( resolve( file ) ) }`, {
				stdout: new WritableStream( { write: ( chunk ) => void chunks.push( chunk ) } ),
			} );
			return Buffer.concat( chunks );
		},
		write: async ( file, content ) => {
			const target = resolve( file, true );
			types.clear();
			await ssh.run(
				`set -e
f=${ shellQuote( target ) }
mkdir -p "$(dirname "$f")"
cat > "$f"`,
				{ stdin: Readable.from( [ Buffer.from( content ) ] ) }
			);
		},
		check: async ( file, write = false ) => {
			const target = resolve( file, write );
			const test = write
				? `[ -w ${ shellQuote( target ) } ]`
				: `[ -f ${ shellQuote( target ) } ] && [ -r ${ shellQuote( target ) } ]`;
			if ( ( await ssh.exec( test ) ).exitCode !== 0 ) {
				throw new Error( `ENOENT: no such file or directory, access '${ target }'` );
			}
		},
		mkdir: async ( folder ) => {
			await ssh.run( `mkdir -p -- ${ shellQuote( resolve( folder, true ) ) }` );
		},
		type: async ( file ) => {
			const target = resolve( file );
			const known = types.get( target );
			if ( known ) {
				return known;
			}
			const output = await ssh.run(
				`f=${ shellQuote(
					target
				) }; if [ -d "$f" ]; then echo directory; elif [ -e "$f" ]; then echo file; fi`
			);
			const type = output.trim();
			return type === 'directory' || type === 'file' ? type : undefined;
		},
		list: async ( folder ) => {
			const target = resolve( folder );
			const output = await ssh.run( `cd -- ${ shellQuote( target ) }
for name in * .[!.]* ..?*; do
	if [ -d "$name" ]; then echo "d $name"; elif [ -e "$name" ]; then echo "f $name"; fi
done` );
			return output
				.split( '\n' )
				.filter( Boolean )
				.map( ( line ) => {
					const name = line.slice( 2 );
					types.set( posix.join( target, name ), line[ 0 ] === 'd' ? 'directory' : 'file' );
					return name;
				} );
		},
		glob: async ( pattern, folder, { ignore, limit } ) => {
			const target = resolve( folder );
			const output = await ssh.run(
				`cd -- ${ shellQuote( target ) } && find . \\( ${ SKIPPED_FOLDERS.map(
					( name ) => `-name ${ name }`
				).join( ' -o ' ) } \\) -prune -o -type f -print | head -n ${ GLOB_LIMIT }`
			);
			const byPath = pattern.includes( '/' );
			const matches: string[] = [];
			for ( const line of output.split( '\n' ) ) {
				const file = line.replace( /^\.\//, '' );
				if (
					! file ||
					! posix.matchesGlob( byPath ? file : posix.basename( file ), pattern ) ||
					ignore.some( ( skip ) => posix.matchesGlob( file, skip ) )
				) {
					continue;
				}
				matches.push( file );
				if ( matches.length >= limit ) {
					break;
				}
			}
			return matches.sort();
		},
		grep: async ( { pattern, path: file, glob, ignoreCase, literal, context, limit } ) => {
			const target = posix.relative( root, resolve( file ?? root ) ) || '.';
			// `grep --include` has no braces and sees only a file's name, so expand braces here and
			// pass the last segment of each; a glob with a folder in it is then checked on the output.
			const globs = glob ? expandBraces( glob ) : [];
			const includes = [ ...new Set( globs.map( ( item ) => posix.basename( item ) ) ) ];
			const byPath = globs.some( ( item ) => item.includes( '/' ) );
			const flags = [
				'-rnI',
				ignoreCase ? '-i' : '',
				literal ? '-F' : '-E',
				context ? `-C ${ Math.max( 0, Math.floor( context ) ) }` : '',
				...includes.map( ( include ) => `--include=${ shellQuote( include ) }` ),
			].filter( Boolean );
			// The pipeline exits as `head` does: an error shows as output on stderr alone.
			const { stdout, stderr } = await ssh.exec(
				`cd -- ${ shellQuote( root ) } && grep ${ flags.join( ' ' ) } ${ SKIPPED_FOLDERS.map(
					( name ) => `--exclude-dir=${ name }`
				).join( ' ' ) } -e ${ shellQuote( pattern ) } -- ${ shellQuote(
					target
				) } | head -n ${ Math.max( 1, Math.floor( limit ) ) }`
			);
			if ( ! stdout && stderr.trim() ) {
				throw new Error( stderr.trim() );
			}
			const result = stdout.replace( /^\.\//gm, '' );
			if ( ! byPath ) {
				return result;
			}
			return result
				.split( '\n' )
				.filter( ( line ) => {
					const name = /^(.*?)[:-]\d+[:-]/.exec( line )?.[ 1 ];
					return ! name || globs.some( ( item ) => posix.matchesGlob( name, item ) );
				} )
				.join( '\n' );
		},
	};

	return {
		path: root,
		url,
		drafts,
		files,
		wpCli: async ( args, io ) => {
			types.clear();
			const { exitCode, stdout, stderr } = await ssh.exec(
				`${ inSite( site, wpCli, { loadSite: true } ) }
studio_wp ${ args.map( shellQuote ).join( ' ' ) }`,
				{
					stdin: io?.stdin && Readable.fromWeb( io.stdin as NodeReadableStream< Uint8Array > ),
					stdout: io?.stdout,
				}
			);
			return { exitCode, stdout, stderr };
		},
		close: () => ssh.close(),
	};
}
