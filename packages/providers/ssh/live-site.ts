import { __, sprintf } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { expandBraces, globMatcher, normalize, relative, resolve as resolvePath } from './posix';
import {
	inSite,
	prepareWpCli,
	shellQuote,
	type Ssh,
	type SshConnection,
	type SshInput,
	type WpCliPhar,
} from './script';
import type { LiveSiteAccess, LiveSiteFiles } from '../types';

/*
 * The agent changes an SSH site live with Studio's WP-CLI and the site's files, over one connection.
 * WordPress itself is read-only, since updates replace it, and wp-config.php with it.
 */

// The agent's file tools resolve paths with this computer's `path`, which makes `/var/www` into
// `C:\var\www` on Windows.
export function serverPath( file: string ): string {
	return normalize( file.replace( /\\/g, '/' ).replace( /^[A-Za-z]:(?=\/)/, '' ) );
}

function isInside( folder: string, file: string ): boolean {
	return ! relative( folder, file ).startsWith( '..' );
}

// WordPress's own files, which its updates replace, and its config.
export function isCoreFile( root: string, file: string ): boolean {
	const inRoot = relative( root, file );
	return (
		/^(wp-admin|wp-includes)(\/|$)/.test( inRoot ) ||
		/^(wp-[^/]*\.php|index\.php|xmlrpc\.php)$/.test( inRoot )
	);
}

const GLOB_LIMIT = 50000;

// The exit code of a read whose file isn't there, or can't be read or changed.
const MISSING = 66;

// Folders searches skip. `.studio-sync` is WordPress Studio's own, with WP-CLI and push backups, which
// some hosts, such as WP Engine, keep in the site's folder.
const SKIPPED_FOLDERS = [ '.git', 'node_modules', '.studio-sync' ];

// What a live site opens through: a connection that is open, which the site closes, and Studio's
// WP-CLI. `Input` is what the connection's commands read besides bytes and web streams.
export interface LiveShell< Input = never > {
	ssh: Pick< Ssh< SshInput | Input >, 'run' | 'exec' > &
		Partial< Pick< Ssh< SshInput | Input >, 'transfer' > > & { close(): Promise< void > };
	wpCli: WpCliPhar< SshInput | Input >;
}

function concat( chunks: Uint8Array[] ): Uint8Array {
	const bytes = new Uint8Array( chunks.reduce( ( length, chunk ) => length + chunk.length, 0 ) );
	let offset = 0;
	for ( const chunk of chunks ) {
		bytes.set( chunk, offset );
		offset += chunk.length;
	}
	return bytes;
}

export async function openLiveSite< Input = never >(
	site: SshConnection,
	url: string,
	{ ssh, wpCli: phar }: LiveShell< Input >
): Promise< LiveSiteAccess > {
	try {
		return liveSiteOver( site, url, ssh, await prepareWpCli( ssh, site, phar ) );
	} catch ( error ) {
		await ssh.close();
		throw error;
	}
}

// The site over a connection whose server has Studio's WP-CLI, as `prepareWpCli` left it: a
// connection kept between turns prepares once.
export function liveSiteOver(
	site: SshConnection,
	url: string,
	ssh: LiveShell[ 'ssh' ],
	{ name: wpCli, drafts }: { name: string; drafts: string }
): LiveSiteAccess {
	const root = normalize( site.path );
	// A folder's entries, read by `list`, which `type` answers from: Ls asks for each one.
	const types = new Map< string, 'file' | 'directory' >();
	const resolve = ( file: string, write = false ): string => {
		const target = resolvePath( root, serverPath( file ) );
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
		read: async ( file, write = false ) => {
			const target = resolve( file, write );
			const chunks: Uint8Array[] = [];
			const { exitCode, stderr } = await ssh.exec(
				`f=${ shellQuote( target ) }
[ -f "$f" ] && [ -r "$f" ]${ write ? ' && [ -w "$f" ]' : '' } || exit ${ MISSING }
cat -- "$f"`,
				{ stdout: new WritableStream( { write: ( chunk ) => void chunks.push( chunk ) } ) }
			);
			if ( exitCode === MISSING ) {
				throw Object.assign(
					new Error( `ENOENT: no such file or directory, access '${ target }'` ),
					{ code: 'ENOENT' }
				);
			}
			if ( exitCode !== 0 ) {
				throw new Error( stderr.trim() || `${ target } could not be read.` );
			}
			return concat( chunks );
		},
		write: async ( file, content ) => {
			const target = resolve( file, true );
			types.clear();
			await ssh.run(
				`set -e
f=${ shellQuote( target ) }
mkdir -p "$(dirname "$f")"
cat > "$f"`,
				{ stdin: typeof content === 'string' ? new TextEncoder().encode( content ) : content }
			);
		},
		remove: async ( file ) => {
			const target = resolve( file, true );
			types.delete( target );
			await ssh.run( `rm -f -- ${ shellQuote( target ) }` );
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
					types.set( resolvePath( target, name ), line[ 0 ] === 'd' ? 'directory' : 'file' );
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
			const matchesPattern = globMatcher( pattern );
			const skipped = ignore.map( globMatcher );
			const matches: string[] = [];
			for ( const line of output.split( '\n' ) ) {
				const file = line.replace( /^\.\//, '' );
				if (
					! file ||
					! matchesPattern( byPath ? file : file.slice( file.lastIndexOf( '/' ) + 1 ) ) ||
					skipped.some( ( skip ) => skip( file ) )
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
			const target = relative( root, resolve( file ?? root ) ) || '.';
			// `grep --include` has no braces and sees only a file's name, so expand braces here and
			// pass the last segment of each; a glob with a folder in it is then checked on the output.
			const globs = glob ? expandBraces( glob ) : [];
			const includes = [
				...new Set( globs.map( ( item ) => item.slice( item.lastIndexOf( '/' ) + 1 ) ) ),
			];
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
			if ( ! byPath || ! glob ) {
				return result;
			}
			const matches = globMatcher( glob );
			return result
				.split( '\n' )
				.filter( ( line ) => {
					const name = /^(.*?)[:-]\d+[:-]/.exec( line )?.[ 1 ];
					return ! name || matches( name );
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
				{ stdin: io?.stdin, stdout: io?.stdout }
			);
			return { exitCode, stdout, stderr };
		},
		close: () => ssh.close(),
	};
}
