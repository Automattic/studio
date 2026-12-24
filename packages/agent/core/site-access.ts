import { toBase64 } from './bytes';
import { join, resolve } from '@studio/agent/core/posix-path';
import { platform } from '@studio/agent/core/platform';
import type { HostSite, StudioAgentHost, WpCliOutput } from '@studio/agent/core/host';
import type { PageSignIn, SignInCookies } from '@studio/agent/core/pages';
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
		read( file: string ): Promise< Uint8Array >;
		write( file: string, content: string | Uint8Array ): Promise< void >;
		remove( file: string ): Promise< void >;
		mkdir( folder: string ): Promise< void >;
		// Undefined when nothing is there.
		type( file: string ): Promise< 'file' | 'directory' | undefined >;
	};
	// Runs with `content` in a scratch file of its own, which WP-CLI can read.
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

// A Studio site on this computer, which only a runtime on a computer reaches.
function localSite( host: StudioAgentHost, site: HostSite ): SiteAccess {
	const open = platform().localSite;
	if ( ! open ) {
		throw new Error( `${ site.name } is on a computer, which this chat can't reach.` );
	}
	return open( host, site );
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

// A session lasts 15 minutes, and making one is a WP-CLI run on the server: a chat's tools share it.
const SIGN_IN_REUSE_MS = 10 * 60_000;
const signIns = new WeakMap<
	LiveSiteAccess,
	{ cookies: ReturnType< SignInCookies >; until: number }
>();

function liveSite( live: LiveSiteAccess ): SiteAccess {
	return {
		path: live.path,
		url: live.url,
		files: live.files,
		withDraft: async ( content, run ) => {
			const file = join( live.drafts, `${ crypto.randomUUID() }.html` );
			try {
				await live.files.write( file, content );
				return await run( file );
			} finally {
				await live.files.remove( file );
			}
		},
		resolve: ( file ) => resolve( live.path, file.replace( /\\/g, '/' ) ),
		wpCli: ( args ) => live.wpCli( args ),
		isRunning: async () => true,
		signIn: () => {
			const held = signIns.get( live );
			if ( held && held.until > Date.now() ) {
				return held.cookies;
			}
			const cookies = live.wpCli( [ 'eval', SIGN_IN ] ).then( ( { exitCode, stdout, stderr } ) => {
				if ( exitCode !== 0 ) {
					throw new Error(
						`Signing in to ${ live.url } failed: ${ stderr.trim() || stdout.trim() }`
					);
				}
				return JSON.parse( stdout.trim().split( '\n' ).pop()! );
			} );
			signIns.set( live, { cookies, until: Date.now() + SIGN_IN_REUSE_MS } );
			cookies.catch( () => signIns.delete( live ) );
			return cookies;
		},
		siteCertificate: false,
	};
}

// How a page of the chat's live site opens: as its administrator, since a site that is private
// or not launched shows its pages to its own people only.
export function liveSignIn(
	{ liveSite: live }: SiteAccessContext,
	url: string
): PageSignIn | undefined {
	return live && new URL( url ).origin === new URL( live.url ).origin
		? liveSite( live ).signIn
		: undefined;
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
	const { path } = platform();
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

// Runs `php` through WP-CLI with `data` decoded into `$data`.
export function evalWithData( site: SiteAccess, php: string, data: unknown ): Promise< string > {
	const encoded = toBase64( new TextEncoder().encode( JSON.stringify( data ) ) );
	return runSiteWpCli( site, [
		'eval',
		`$data = json_decode( base64_decode( '${ encoded }' ), true );\n${ php }`,
	] );
}
