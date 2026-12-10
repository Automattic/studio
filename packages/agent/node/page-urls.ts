import { BlockList, isIP } from 'node:net';
import type { StudioAgentHost } from '@studio/agent/node/host';

// Loopback, private, link-local and shared address ranges: other software on
// this machine or its network, which the browser tools only reach for a Studio site.
const LOCAL_NETWORK = new BlockList();
for ( const [ address, prefix ] of [
	[ '0.0.0.0', 8 ],
	[ '10.0.0.0', 8 ],
	[ '100.64.0.0', 10 ],
	[ '127.0.0.0', 8 ],
	[ '169.254.0.0', 16 ],
	[ '172.16.0.0', 12 ],
	[ '192.168.0.0', 16 ],
] as const ) {
	LOCAL_NETWORK.addSubnet( address, prefix, 'ipv4' );
}
for ( const [ address, prefix ] of [
	[ '::', 128 ],
	[ '::1', 128 ],
	[ 'fc00::', 7 ],
	[ 'fe80::', 10 ],
] as const ) {
	LOCAL_NETWORK.addSubnet( address, prefix, 'ipv6' );
}
const LOOPBACK = new BlockList();
LOOPBACK.addSubnet( '127.0.0.0', 8, 'ipv4' );
LOOPBACK.addAddress( '::1', 'ipv6' );

function hostAddress( hostname: string ): string {
	return hostname
		.replace( /^\[|\]$/g, '' )
		.replace( /\.+$/, '' )
		.toLowerCase();
}

function isLoopbackName( host: string ): boolean {
	return host === 'localhost' || host.endsWith( '.localhost' );
}

function inRange( range: BlockList, host: string ): boolean {
	const version = isIP( host );
	return version !== 0 && range.check( host, version === 4 ? 'ipv4' : 'ipv6' );
}

function isLocalNetworkHost( hostname: string ): boolean {
	const host = hostAddress( hostname );
	return isLoopbackName( host ) || inRange( LOCAL_NETWORK, host );
}

// `localhost`, `127.0.0.1` and `[::1]` reach the same server.
function originKey( url: URL ): string {
	const host = hostAddress( url.hostname );
	const loopback = isLoopbackName( host ) || inRange( LOOPBACK, host );
	const port = url.port || ( url.protocol === 'https:' ? '443' : '80' );
	return `${ url.protocol }//${ loopback ? 'localhost' : host }:${ port }`;
}

/**
 * The browser tools open web pages: not `file:`, `chrome:` or `data:` URLs,
 * which reach files and settings on this machine.
 */
export function parseWebUrl( url: string ): URL {
	let parsed: URL;
	try {
		parsed = new URL( url );
	} catch {
		throw new Error( `Not a valid URL: ${ url }` );
	}
	if ( parsed.protocol !== 'http:' && parsed.protocol !== 'https:' ) {
		throw new Error( `Only http and https pages can be opened, not ${ parsed.protocol } URLs.` );
	}
	if ( parsed.username || parsed.password ) {
		throw new Error( 'URLs with a user name or password cannot be opened.' );
	}
	return parsed;
}

/**
 * Which URLs a browser tool may load: public web pages, and addresses on this
 * machine or its network only when they are a Studio site's.
 */
async function getSiteOrigins( host: StudioAgentHost ): Promise< Set< string > > {
	const sites = await host.sites.all();
	return new Set(
		sites.flatMap( ( site ) => {
			try {
				return [ originKey( new URL( site.url ) ) ];
			} catch {
				return [];
			}
		} )
	);
}

async function getPageUrlPolicy(
	host: StudioAgentHost,
	siteUrl?: string
): Promise< ( url: string ) => boolean > {
	const siteOrigins = await getSiteOrigins( host );
	if ( siteUrl ) {
		siteOrigins.add( originKey( new URL( siteUrl ) ) );
	}
	return ( url ) => {
		let parsed: URL;
		try {
			parsed = new URL( url );
		} catch {
			return false;
		}
		if ( parsed.protocol === 'file:' ) {
			return false;
		}
		if ( parsed.protocol !== 'http:' && parsed.protocol !== 'https:' ) {
			// data: and blob: resources a page builds for itself.
			return true;
		}
		return ! isLocalNetworkHost( parsed.hostname ) || siteOrigins.has( originKey( parsed ) );
	};
}

/**
 * Checks a URL a browser tool was asked to open, and returns the policy for
 * everything the page loads after it, redirects included.
 */
export async function checkPageUrl(
	url: string,
	host: StudioAgentHost,
	// The site the page is on, such as the live site a chat works on: its address opens even on
	// this machine or its network.
	siteUrl?: string
): Promise< ( url: string ) => boolean > {
	const parsed = parseWebUrl( url );
	const allowUrl = await getPageUrlPolicy( host, siteUrl );
	if ( ! allowUrl( parsed.href ) ) {
		throw new Error(
			`${ parsed.origin } is not a Studio site. The browser tools open Studio sites and public web pages, not other addresses on this machine or its network.`
		);
	}
	return allowUrl;
}

/**
 * Whether a URL is on a Studio site, whose HTTPS certificate comes from Studio's
 * own CA; see `PageOptions.siteCertificate`.
 */
export async function isStudioSiteUrl( url: string, host: StudioAgentHost ): Promise< boolean > {
	let parsed: URL;
	try {
		parsed = new URL( url );
	} catch {
		return false;
	}
	return ( await getSiteOrigins( host ) ).has( originKey( parsed ) );
}

/**
 * A page of a site: the path stays on the site, whatever it holds. One leading
 * slash, whether or not the site URL already ends with one.
 */
export function sitePageUrl( siteUrl: string, pagePath?: string ): string {
	let base = siteUrl;
	while ( base.endsWith( '/' ) ) {
		base = base.slice( 0, -1 );
	}
	const relative = ( pagePath ?? '' ).trim().replace( /^[/\\]+/, '' );
	const url = `${ base }/${ relative }`;
	if ( new URL( url ).origin !== new URL( siteUrl ).origin ) {
		throw new Error( `The path ${ pagePath } leaves the site ${ siteUrl }.` );
	}
	return url;
}
