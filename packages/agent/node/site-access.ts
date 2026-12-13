import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { HostSite, StudioAgentHost, WpCliOutput } from '@studio/agent/node/host';
import type { PageSignIn } from '@studio/agent/node/pages';
import type { LiveSiteAccess } from '@studio/providers';

/**
 * A site as the tools that change it reach it: its files, WP-CLI and its pages. A local Studio site
 * and a live site on a provider's server look the same to them, the way pi's file tools take their
 * operations.
 */
export interface SiteAccess {
	// The site's folder, on this computer or on the server. Relative paths in `files` start there.
	path: string;
	url: string;
	files: {
		read( file: string ): Promise< Buffer >;
		write( file: string, content: string | Uint8Array ): Promise< void >;
		mkdir( folder: string ): Promise< void >;
		// Undefined when nothing is there.
		type( file: string ): Promise< 'file' | 'directory' | undefined >;
	};
	// Run with a private scratch file without modifying the caller's source file.
	withDraft< T >( content: string, run: ( file: string ) => Promise< T > ): Promise< T >;
	// The absolute path of a file, as `files` takes it.
	resolve( file: string ): string;
	wpCli( args: string[], signal?: AbortSignal ): Promise< WpCliOutput >;
	// Whether WP-CLI and the pages can reach the site: a local site runs only once started.
	isRunning(): Promise< boolean >;
	// How the site's pages open as its administrator.
	signIn: PageSignIn;
	// Studio serves its own sites with certificates from its CA.
	siteCertificate: boolean;
}

// What a tool call knows of the sites it can reach.
export interface SiteAccessContext {
	host: StudioAgentHost;
	// The live site the chat works on: the tools change it rather than a local site.
	liveSite?: LiveSiteAccess;
}

function localSite( host: StudioAgentHost, site: HostSite ): SiteAccess {
	const resolve = ( file: string ) => path.resolve( site.path, file );
	return {
		path: site.path,
		url: site.url,
		files: {
			read: ( file ) => readFile( resolve( file ) ),
			write: async ( file, content ) => {
				await mkdir( path.dirname( resolve( file ) ), { recursive: true } );
				await writeFile( resolve( file ), content );
			},
			mkdir: async ( folder ) => void ( await mkdir( resolve( folder ), { recursive: true } ) ),
			type: async ( file ) => {
				const stats = await stat( resolve( file ) ).catch( () => undefined );
				return stats && ( stats.isDirectory() ? 'directory' : 'file' );
			},
		},
		withDraft: async ( content, run ) => {
			const dir = await mkdtemp( path.join( os.tmpdir(), 'studio-post-' ) );
			try {
				const file = path.join( dir, 'post.html' );
				await writeFile( file, content );
				return await run( file );
			} finally {
				await rm( dir, { recursive: true, force: true } );
			}
		},
		resolve,
		wpCli: ( args, signal ) => host.sites.wpCli( site, args, signal ),
		isRunning: () => host.sites.isRunning( site ),
		signIn: true,
		siteCertificate: true,
	};
}

// Signs in as the site's first administrator, with a session that ends in 15 minutes.
const SIGN_IN = `$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'fields' => 'ID' ) );
if ( ! $admins ) {
	WP_CLI::error( 'The site has no administrator to sign in as.' );
}
$user = (int) $admins[0];
$expiration = time() + 15 * MINUTE_IN_SECONDS;
$token = WP_Session_Tokens::get_instance( $user )->create( $expiration );
$secure = 'https' === wp_parse_url( get_option( 'siteurl' ), PHP_URL_SCHEME );
echo wp_json_encode( array(
	array( 'name' => $secure ? SECURE_AUTH_COOKIE : AUTH_COOKIE, 'value' => wp_generate_auth_cookie( $user, $expiration, $secure ? 'secure_auth' : 'auth', $token ) ),
	array( 'name' => LOGGED_IN_COOKIE, 'value' => wp_generate_auth_cookie( $user, $expiration, 'logged_in', $token ) ),
) );`;

function liveSite( live: LiveSiteAccess ): SiteAccess {
	return {
		path: live.path,
		url: live.url,
		files: live.files,
		withDraft: async ( content, run ) => {
			const file = path.posix.join( live.drafts, `${ randomUUID() }.html` );
			try {
				await live.files.write( file, content );
				return await run( file );
			} finally {
				await live.files.remove( file );
			}
		},
		resolve: ( file ) => path.posix.resolve( live.path, file.replace( /\\/g, '/' ) ),
		wpCli: ( args ) => live.wpCli( args ),
		isRunning: async () => true,
		signIn: async () => {
			const { exitCode, stdout, stderr } = await live.wpCli( [ 'eval', SIGN_IN ] );
			if ( exitCode !== 0 ) {
				throw new Error(
					`Signing in to ${ live.url } failed: ${ stderr.trim() || stdout.trim() }`
				);
			}
			return JSON.parse( stdout.trim().split( '\n' ).pop()! );
		},
		siteCertificate: false,
	};
}

// The site a call names. In a live chat, that's always the live site.
export async function openSite(
	{ host, liveSite: live }: SiteAccessContext,
	nameOrPath: string
): Promise< SiteAccess > {
	return live ? liveSite( live ) : localSite( host, await host.sites.resolve( nameOrPath ) );
}

// The site that holds all of `files`: in a live chat the live site, else the Studio site they're in.
export async function openSiteOf(
	{ host, liveSite: live }: SiteAccessContext,
	files: string[]
): Promise< SiteAccess > {
	if ( live ) {
		return liveSite( live );
	}
	const site = ( await host.sites.all() ).find( ( candidate ) =>
		files.every( ( file ) =>
			path.resolve( file ).startsWith( path.resolve( candidate.path ) + path.sep )
		)
	);
	if ( ! site ) {
		throw new Error( `These files must all be inside one Studio site: ${ files.join( ', ' ) }` );
	}
	return localSite( host, site );
}

// Runs WP-CLI and gives its output, or throws when it fails.
export async function runSiteWpCli(
	site: SiteAccess,
	args: string[],
	signal?: AbortSignal
): Promise< string > {
	const { exitCode, stdout, stderr } = await site.wpCli( args, signal );
	if ( exitCode !== 0 ) {
		const detail = ( stderr || stdout ).trim();
		throw new Error( `WP-CLI exited with code ${ exitCode }${ detail ? `: ${ detail }` : '' }` );
	}
	return stdout;
}
