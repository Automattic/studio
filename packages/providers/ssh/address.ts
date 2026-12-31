import { __ } from '@wordpress/i18n';
import { z } from 'zod';

// Where a site lives on a server: `ssh <destination> -p <port>`, then `cd <path>`.
export interface SshTarget {
	// `host`, `user@host`, or an alias from the user's `~/.ssh/config`.
	destination: string;
	port?: number;
	// The WordPress root, absolute or relative to the login directory.
	path: string;
	// One site of the network at that path, connected by itself: `networkSite`'s form.
	site?: string;
	// Files that sign in and check the server instead of the user's own keys and known hosts.
	// The key is always an Ed25519 one Studio made.
	identity?: { key: string; knownHosts: string };
}

// No whitespace, shell metacharacters or leading `-`, which `ssh` would read as an option.
const DESTINATION = /^(?:[\w.-]+@)?[A-Za-z0-9][\w.-]*$/;

// Ends the address of a network's site that is connected by itself.
const SITE_SUFFIX = /\?site=([^?]+)$/;

/**
 * A site of a network as `news.example.com` or `example.com/news`, from that or its URL. Undefined
 * when it isn't one.
 */
export function networkSite( value: string ): string | undefined {
	const address = value.trim();
	const url = URL.parse( /^https?:\/\//i.test( address ) ? address : `https://${ address }` );
	if ( ! url || url.username || url.search || url.hash || /[\s\\]/.test( address ) )
		return undefined;
	return `${ url.host }${ url.pathname }`.replace( /\/$/, '' );
}

/**
 * Reads `user@host:/path` (scp's form) or `ssh://user@host:port/path`, with `?site=…` after either
 * for one site of a network. Returns undefined when the address names no host or no path.
 */
export function parseSshAddress( address: string ): SshTarget | undefined {
	const site = networkSite( SITE_SUFFIX.exec( address.trim() )?.[ 1 ] ?? '' );
	const value = site ? address.trim().replace( SITE_SUFFIX, '' ) : address.trim();
	let target: SshTarget;
	if ( value.startsWith( 'ssh://' ) ) {
		let url: URL;
		try {
			url = new URL( value );
		} catch {
			return undefined;
		}
		target = {
			destination: url.username
				? `${ decodeURIComponent( url.username ) }@${ url.hostname }`
				: url.hostname,
			path: decodeURIComponent( url.pathname ),
			...( url.port ? { port: Number( url.port ) } : {} ),
		};
	} else {
		const separator = value.indexOf( ':' );
		if ( separator < 0 ) {
			return undefined;
		}
		target = { destination: value.slice( 0, separator ), path: value.slice( separator + 1 ) };
	}
	target.path = sitePath( target.path );
	if ( site ) target.site = site;
	return DESTINATION.test( target.destination ) && isSitePath( target.path ) ? target : undefined;
}

export function sitePath( value: string ): string {
	const path = value.trim();
	let end = path.length;
	while ( end > 1 && path[ end - 1 ] === '/' ) end--;
	return path.slice( 0, end );
}

// Whether the value names a WordPress folder: not the server's root, on one line.
export function isSitePath( value: string ): boolean {
	const path = sitePath( value );
	return !! path && path !== '/' && ! /[\0\n\r]/.test( path );
}

// A host as `ssh` takes it: a name from the user's SSH config, `user@server` or `user@server:port`.
export function parseSshHost( value: string ): Omit< SshTarget, 'path' > | undefined {
	const match = /^([^:]+)(?::(\d{1,5}))?$/.exec( value.trim() );
	if ( ! match || ! DESTINATION.test( match[ 1 ] ) ) {
		return undefined;
	}
	return { destination: match[ 1 ], ...( match[ 2 ] ? { port: Number( match[ 2 ] ) } : {} ) };
}

// The address in one form, which identifies the site: scp's, or a URL when it needs a port.
export function formatSshAddress( { destination, port, path, site }: SshTarget ): string {
	const address = port ? `ssh://${ destination }:${ port }${ path }` : `${ destination }:${ path }`;
	return site ? `${ address }?site=${ site }` : address;
}

// A command such as `/opt/plesk/php/8.3/bin/php`: words of path characters, which the server's shell
// runs.
export function isPhpCommand( command: string ): boolean {
	return /^[\w./~@+=-]+(?: [\w./~@+=-]+)*$/.test( command );
}

// A host of the user's SSH config, with who and where it connects as.
export interface SshHost {
	name: string;
	// `user@hostname`, then `:port` when it isn't 22, as `ssh -G` reads them.
	description?: string;
}

// The host of the config that connects as `user@server[:port]`, which `ssh` alone wouldn't apply
// to that address.
export function findConfigHost( hosts: SshHost[], value: string ): SshHost | undefined {
	const target = parseSshHost( value );
	if ( ! target?.destination.includes( '@' ) ) {
		return undefined;
	}
	const port = target.port && target.port !== 22 ? `:${ target.port }` : '';
	const address = `${ target.destination }${ port }`.toLowerCase();
	return hosts.find( ( host ) => host.description?.toLowerCase() === address );
}

// A host to add to the user's SSH config: each value goes on a config line of its own.
export const sshHostInput = () =>
	z.object( {
		name: z
			.string()
			.regex( /^[A-Za-z0-9][\w.-]*$/, {
				message: __( 'Use letters, numbers, dots, dashes and underscores.' ),
			} )
			.meta( { title: __( 'Name' ), examples: [ 'acme-production' ] } ),
		server: z
			.string()
			// The port has a field of its own.
			.refine( ( value ) => ! value.includes( ':' ) && !! parseSshHost( value ), {
				message: __( 'Enter the user and server, such as deploy@example.com.' ),
			} )
			.meta( {
				title: __( 'Server' ),
				description: __( 'The SSH user and server.' ),
				examples: [ 'deploy@example.com' ],
			} ),
		port: z
			.string()
			.regex( /^(\d{1,5})?$/, { message: __( 'Enter a port number.' ) } )
			.meta( {
				title: __( 'Port' ),
				description: __( 'Leave empty for 22.' ),
				examples: [ '22' ],
			} ),
		key: z
			.string()
			.regex( /^[^"\0\r\n]*$/, { message: __( 'Enter the path to a private key file.' ) } )
			.meta( {
				title: __( 'SSH key' ),
				description: __( 'A private key. Leave empty to use your SSH agent or config.' ),
				examples: [ '~/.ssh/id_ed25519' ],
			} ),
	} );
