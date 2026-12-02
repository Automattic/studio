import { readBlobAsDataUrl } from '@studio/agent/protocol/composer-attachments';
import { fromBase64 } from '@studio/agent/shared/base64';
import { wpcomApproval, WPCOM_HOST } from '@studio/agent/shared/remote-hosts';
import { escapeRegex } from '@studio/common/lib/escape-regex';
import { normalizeHostname } from '@studio/common/lib/normalize-hostname';
import { isSnapshotExpired } from '@studio/common/lib/snapshots';
import { syncOptionSchema, type SyncOption, SyncSite } from '@studio/common/types/sync';
import { getProvider, parseRemoteSite } from '@studio/providers';
import { getProviderServices } from '@studio/providers/services';
import { posix } from 'pathe';
import { phpQuote } from '../php';
import { getSiteUrl, loadPlaygroundClient } from '../playground';
import { exportDatabaseSql, exportSiteZip } from '../site-data';
import { openSitePage, type SitePage } from '../site-page';
import type { StaticSiteRecord, StaticSites } from '../sites';
import type { WpcomAuth } from '../wpcom-auth';
import type { WpcomServices } from '../wpcom-services';
import type {
	HostFiles,
	HostPage,
	HostPages,
	HostPath,
	HostSite,
	HostSiteListing,
	RemoteHost,
	StudioAgentHost,
} from '@studio/agent/browser';
import type { PlaygroundClient } from '@wp-playground/client';

// Inside a site's runtime, `/sites/<slug>` is `/wordpress`.
const DOCROOT = '/wordpress';
const WP_CLI_PATH = '/tmp/wp-cli.phar';
const SITES_ROOT = '/sites';
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/g;

const path: HostPath = {
	join: posix.join,
	resolve: ( ...paths ) => posix.resolve( '/', ...paths ),
	relative: posix.relative,
	dirname: posix.dirname,
	basename: posix.basename,
	extname: posix.extname,
	isAbsolute: posix.isAbsolute,
	sep: '/',
	fileURLToPath: ( url ) => decodeURIComponent( new URL( url ).pathname ),
};

function parseSyncOptions( value: string ): SyncOption[] {
	return value.split( ',' ).map( ( option ) => syncOptionSchema.parse( option.trim() ) );
}

// wp-cli.phar lives in the runtime's /tmp, which a restart empties.
async function ensureWpCli( client: PlaygroundClient ): Promise< void > {
	if ( await client.fileExists( WP_CLI_PATH ) ) {
		return;
	}
	const { defaultWpCliResource } = await loadPlaygroundClient();
	const response = await fetch( ( defaultWpCliResource as { url: string } ).url );
	if ( ! response.ok ) {
		throw new Error( 'WP-CLI could not be downloaded.' );
	}
	await client.writeFile( WP_CLI_PATH, new Uint8Array( await response.arrayBuffer() ) );
}

// Browsers cannot put an element in :hover from a script, so the stylesheet's
// :hover rules are copied onto an attribute set on the element and its ancestors.
function hoverScript( selector: string | null ) {
	document.getElementById( 'studio-hover' )?.remove();
	document
		.querySelectorAll( '[data-studio-hover]' )
		.forEach( ( element ) => element.removeAttribute( 'data-studio-hover' ) );
	if ( ! selector ) {
		return;
	}
	const element = document.querySelector( selector );
	if ( ! element ) {
		throw new Error( `No element matches ${ selector }` );
	}
	for ( let node: Element | null = element; node; node = node.parentElement ) {
		node.setAttribute( 'data-studio-hover', '' );
	}
	const css: string[] = [];
	const collect = ( list: CSSRuleList ) => {
		for ( const rule of Array.from( list ) ) {
			if ( rule instanceof CSSStyleRule && rule.selectorText.includes( ':hover' ) ) {
				css.push(
					`${ rule.selectorText.replace( /:hover/g, '[data-studio-hover]' ) } { ${
						rule.style.cssText
					} }`
				);
			} else if ( 'cssRules' in rule ) {
				collect( ( rule as CSSGroupingRule ).cssRules );
			}
		}
	};
	for ( const sheet of Array.from( document.styleSheets ) ) {
		try {
			collect( sheet.cssRules );
		} catch {
			// A cross-origin stylesheet keeps its rules to itself.
		}
	}
	const style = document.createElement( 'style' );
	style.id = 'studio-hover';
	style.textContent = css.join( '\n' );
	document.head.appendChild( style );
}

function navigationStatusScript() {
	const entry = performance.getEntriesByType( 'navigation' )[ 0 ] as
		| ( PerformanceEntry & { responseStatus?: number } )
		| undefined;
	return entry?.responseStatus ?? 200;
}

function toHostPage( page: SitePage, url: string, status: number ): HostPage {
	let closed = false;
	return {
		evaluate: ( script: ( arg?: unknown ) => unknown, arg?: unknown ) =>
			arg === undefined ? page.evaluate( script ) : page.evaluate( script, arg ),
		waitFor: ( condition, timeoutMs ) => page.waitFor( condition, timeoutMs ),
		hover: async ( selector ) => {
			await page.evaluate( hoverScript, selector );
		},
		// The page bridge captures JPEGs, from `clip.y` down.
		screenshot: async ( { clip } ) => {
			const dataUrl = await page.capture( { offset: clip?.y ?? 0, maxHeight: clip?.height } );
			return fromBase64( dataUrl.slice( dataUrl.indexOf( ',' ) + 1 ) );
		},
		url: () => url,
		status: () => status,
		isClosed: () => closed,
		close: async () => {
			closed = true;
			page.close();
		},
	} as HostPage;
}

// What the page provides for the agent.
export interface StaticAgentPage {
	// A file the user attached to the chat, by the path its prompt names.
	readAttachment( path: string ): File | undefined;
	// Saves a file to the user's computer through the browser.
	download( data: BlobPart, filename: string, type: string ): void;
}

export interface StaticAgentHostDeps extends StaticAgentPage {
	sites: StaticSites;
	auth: WpcomAuth;
	wpcom: WpcomServices;
}

/**
 * The agent's host in Studio on the web: sites run in Playground, their files
 * are the runtimes' files under `/sites/<slug>`, pages load in off-screen
 * frames, and WordPress.com requests go from the browser. Paths outside a site,
 * such as images the agent saved and files the user attached, live in memory
 * for as long as the page.
 */
export function createStaticAgentHost( deps: StaticAgentHostDeps ): StudioAgentHost {
	const { sites, auth, wpcom } = deps;
	const memory = new Map< string, Uint8Array >();

	const hostSite = ( record: StaticSiteRecord ): HostSite => ( {
		id: record.id,
		name: record.name,
		path: record.path,
		url: getSiteUrl( record.scope ),
		phpVersion: record.phpVersion,
		adminPassword: record.adminPassword,
	} );

	async function findSite( nameOrPath: string ): Promise< StaticSiteRecord > {
		const records = await sites.list();
		const needle = nameOrPath.trim().replace( /\/+$/, '' );
		const site =
			( await sites.findByPath( needle ) ) ??
			records.find( ( record ) => record.id === needle ) ??
			records.find( ( record ) => record.name.toLowerCase() === needle.toLowerCase() ) ??
			records.find( ( record ) => needle.startsWith( getSiteUrl( record.scope ) ) );
		if ( ! site ) {
			throw new Error(
				`No site matches "${ nameOrPath }". Sites: ${
					records.map( ( record ) => `${ record.name } (${ record.path })` ).join( ', ' ) || 'none'
				}`
			);
		}
		return site;
	}

	// The site a path is in and the path in its runtime, or nothing for a path
	// outside every site.
	async function locate( file: string ) {
		const normalized = path.resolve( file );
		const site = await sites.findByPath( normalized );
		if ( ! site ) {
			return undefined;
		}
		return {
			site,
			client: await sites.client( site.id ),
			fsPath: `${ DOCROOT }${ normalized.slice( site.path.length ) }`,
		};
	}

	const fromMemory = ( file: string ) => {
		const attachment = deps.readAttachment( file );
		if ( attachment ) {
			return attachment.arrayBuffer().then( ( buffer ) => new Uint8Array( buffer ) );
		}
		const bytes = memory.get( path.resolve( file ) );
		if ( ! bytes ) {
			throw new Error( `${ file } does not exist.` );
		}
		return Promise.resolve( bytes );
	};

	const files: HostFiles = {
		read: async ( file ) => {
			const located = await locate( file );
			return located ? located.client.readFileAsBuffer( located.fsPath ) : fromMemory( file );
		},
		readText: async ( file ) => new TextDecoder().decode( await files.read( file ) ),
		write: async ( file, data ) => {
			const located = await locate( file );
			if ( ! located ) {
				memory.set(
					path.resolve( file ),
					typeof data === 'string' ? new TextEncoder().encode( data ) : data
				);
				return;
			}
			await located.client.mkdirTree( path.dirname( located.fsPath ) );
			await located.client.writeFile( located.fsPath, data );
		},
		exists: async ( file ) => {
			const located = await locate( file );
			return located
				? located.client.fileExists( located.fsPath )
				: memory.has( path.resolve( file ) ) || Boolean( deps.readAttachment( file ) );
		},
		isDirectory: async ( file ) => {
			const located = await locate( file );
			if ( located ) {
				return located.client.isDir( located.fsPath );
			}
			const prefix = `${ path.resolve( file ).replace( /\/$/, '' ) }/`;
			return (
				path.resolve( file ) === SITES_ROOT ||
				[ ...memory.keys() ].some( ( key ) => key.startsWith( prefix ) )
			);
		},
		mkdir: async ( directory ) => {
			const located = await locate( directory );
			await located?.client.mkdirTree( located.fsPath );
		},
		list: async ( directory ) => {
			const located = await locate( directory );
			if ( ! located ) {
				if ( path.resolve( directory ) === SITES_ROOT ) {
					return ( await sites.list() ).map( ( record ) => ( {
						name: path.basename( record.path ),
						directory: true,
					} ) );
				}
				const prefix = `${ path.resolve( directory ).replace( /\/$/, '' ) }/`;
				const names = new Map< string, boolean >();
				for ( const key of memory.keys() ) {
					if ( key.startsWith( prefix ) ) {
						const [ name, ...rest ] = key.slice( prefix.length ).split( '/' );
						names.set( name, rest.length > 0 );
					}
				}
				return [ ...names ].map( ( [ name, isDirectory ] ) => ( {
					name,
					directory: isDirectory,
				} ) );
			}
			const { client, fsPath } = located;
			return Promise.all(
				( await client.listFiles( fsPath ) ).map( async ( name ) => ( {
					name,
					directory: await client.isDir( `${ fsPath }/${ name }` ),
				} ) )
			);
		},
		// One PHP call instead of a request per folder.
		walk: async ( directory ) => {
			const located = await locate( directory );
			if ( ! located ) {
				const prefix = `${ path.resolve( directory ).replace( /\/$/, '' ) }/`;
				return [ ...memory.keys() ]
					.filter( ( key ) => key.startsWith( prefix ) )
					.map( ( key ) => key.slice( prefix.length ) );
			}
			const response = await located.client.run( {
				code: `<?php
$base = ${ phpQuote( located.fsPath ) };
$found = array();
$iterator = new RecursiveIteratorIterator( new RecursiveDirectoryIterator( $base, FilesystemIterator::SKIP_DOTS ) );
foreach ( $iterator as $file ) {
	$found[] = substr( $file->getPathname(), strlen( $base ) + 1 );
	if ( count( $found ) >= 50000 ) { break; }
}
echo implode( "\\n", $found );`,
			} );
			return response.text.split( '\n' ).filter( Boolean );
		},
	};

	// The site a URL points at, and its path there.
	async function pageOf( url: string ) {
		for ( const record of await sites.list() ) {
			const siteUrl = getSiteUrl( record.scope );
			if ( url === siteUrl || url.startsWith( `${ siteUrl }/` ) ) {
				return { record, sitePath: url.slice( siteUrl.length ) || '/' };
			}
		}
		throw new Error( `${ url } is not a page of a Studio site.` );
	}

	const pages: HostPages = {
		async open( target, options = {} ) {
			const size = options.viewport;
			let page: SitePage;
			let url: string;
			if ( 'html' in target ) {
				page = await openSitePage( { html: target.html }, size );
				url = 'about:srcdoc';
			} else {
				const { record, sitePath } = await pageOf( target.url );
				await sites.start( record.id );
				url = target.url;
				const scopePath = new URL( getSiteUrl( record.scope ) ).pathname.replace( /\/$/, '' );
				page = await openSitePage(
					{
						scope: record.scope,
						path: target.signIn
							? `/studio-auto-login?redirect_to=${ encodeURIComponent( scopePath + sitePath ) }`
							: sitePath,
					},
					size
				);
			}
			if ( options.colorScheme ) {
				await page.setColorScheme( options.colorScheme );
			}
			if ( options.initScript ) {
				await page.evaluate( options.initScript );
			}
			const status = 'html' in target ? 0 : await page.evaluate( navigationStatusScript );
			return toHostPage( page, url, status );
		},
		async fetchText( url ) {
			const { record, sitePath } = await pageOf( url );
			const client = await sites.client( record.id );
			const response = await client.request( { url: sitePath } );
			return { status: response.httpStatusCode, body: response.text };
		},
	};

	// Studio on the web can't make the static export other providers publish, so it syncs with
	// WordPress.com only.
	async function findRemoteSite( site: HostSite, named: string | undefined ) {
		const { provider, identifier: remoteSite } = parseRemoteSite( named );
		if ( provider !== 'wpcom' ) {
			throw new Error(
				`Studio on the web publishes only to WordPress.com; publishing to ${
					getProvider( provider ).label
				} needs the Studio app.`
			);
		}
		if ( ! ( await auth.token() ) ) {
			throw new Error(
				'This needs WordPress.com authentication: ask the user to log in to WordPress.com from Settings.'
			);
		}
		if ( ! remoteSite ) {
			const connected = await wpcom.getConnectedSites( site.id );
			if ( connected.length !== 1 ) {
				throw new Error( 'Name the WordPress.com site to sync with.' );
			}
			return connected[ 0 ];
		}
		const needle = remoteSite.trim();
		const host = normalizeHostname( needle );
		const remote = ( await wpcom.fetchSyncableSites() ).find(
			( candidate ) =>
				String( candidate.id ) === needle || normalizeHostname( candidate.url ) === host
		);
		if ( ! remote ) {
			throw new Error( `No WordPress.com site of the user matches "${ remoteSite }".` );
		}
		if ( remote.syncSupport !== 'syncable' && remote.syncSupport !== 'already-connected' ) {
			throw new Error( `"${ remote.name }" cannot be synced (${ remote.syncSupport }).` );
		}
		if (
			! ( await wpcom.getConnectedSites( site.id ) ).some( ( entry ) => entry.id === remote.id )
		) {
			await wpcom.connectSite( site.id, remote );
		}
		return remote;
	}

	// The user's WordPress.com sites that `read` lists, once they are logged in.
	async function wpcomListing(
		read: () => Promise< HostSiteListing[ 'sites' ] >
	): Promise< HostSiteListing > {
		if ( ! ( await auth.token() ) ) {
			return { signedIn: false, sites: [] };
		}
		try {
			return { signedIn: true, sites: await read() };
		} catch ( error ) {
			return {
				signedIn: true,
				sites: [],
				error: error instanceof Error ? error.message : String( error ),
			};
		}
	}

	const wpcomHost: RemoteHost = {
		...WPCOM_HOST,
		sites: {
			listKey: 'wordpressCom',
			list: () => wpcomListing( () => wpcom.fetchSyncableSites() ),
			// WordPress.com's own server states what a site's plan and the user's role allow.
			facts: async () => [],
		},
		mcpServer: async () => {
			const token = ( await auth.token() )?.accessToken;
			return token
				? {
						url: 'https://public-api.wordpress.com/wpcom/v2/mcp/v2',
						headers: { Authorization: `Bearer ${ token }` },
						approval: wpcomApproval,
				  }
				: undefined;
		},
	};

	async function snapshotsOf( site: HostSite ) {
		return ( await wpcom.getSnapshots() ).filter(
			( snapshot ) => snapshot.localSiteId === site.id
		);
	}

	return {
		sitesRoot: SITES_ROOT,
		sites: {
			resolve: async ( nameOrPath ) => hostSite( await findSite( nameOrPath ) ),
			findByFolder: async ( folder ) => {
				const record = await sites.findByPath( folder );
				return record && hostSite( record );
			},
			all: async () => ( await sites.list() ).map( hostSite ),
			list: async () =>
				( await sites.getDetails() ).map( ( { adminPassword: _password, ...details } ) => details ),
			status: async ( site ) => {
				const record = await sites.get( site.id );
				return {
					url: getSiteUrl( record.scope ),
					path: record.path,
					emailPath: '',
					running: sites.runtimes.isRunning( record.id ),
					phpVersion: record.phpVersion,
					wpVersion: record.wpVersion,
					fileAccess: 'site-directory',
					xdebug: false,
					adminUsername: record.adminUsername,
					adminEmail: record.adminEmail,
				};
			},
			create: async ( name, sitePath ) => {
				await sites.create( { name, path: sitePath } );
			},
			start: ( site ) => sites.start( site.id ),
			stop: ( site ) => sites.stop( site.id ),
			delete: async ( site ) => {
				await sites.delete( site.id );
				return { warnings: [] };
			},
			isRunning: async ( site ) => sites.runtimes.isRunning( site.id ),
			import: async ( site, file ) => {
				const bytes = await files.read( file );
				await sites.import( site.id, new File( [ bytes as BlobPart ], path.basename( file ) ) );
			},
			export: async ( site, file, mode ) => {
				const client = await sites.client( site.id );
				const name = path.basename( file );
				if ( mode === 'db' ) {
					deps.download( await exportDatabaseSql( client ), name, 'application/sql' );
				} else {
					deps.download( ( await exportSiteZip( client ) ) as BlobPart, name, 'application/zip' );
				}
			},
			wpCli: async ( site, args ) => {
				const client = await sites.client( site.id );
				await ensureWpCli( client );
				// Site paths map into the runtime; anything but a plain word is quoted.
				const sitePath = new RegExp( `${ escapeRegex( site.path ) }(?=/|$)`, 'g' );
				const command = args
					.map( ( arg ) => arg.replace( sitePath, DOCROOT ) )
					.map( ( arg ) =>
						/^[\w@%+=:,./-]+$/.test( arg ) ? arg : `'${ arg.replace( /'/g, `'\\''` ) }'`
					)
					.join( ' ' );
				try {
					const response = await (
						await loadPlaygroundClient()
					).wpCLI( client, {
						command: `wp --path=${ DOCROOT } ${ command }`,
					} );
					return {
						exitCode: response.exitCode ?? 0,
						stdout: response.text.replace( /^#!.*\n/, '' ).replace( ANSI_ESCAPE, '' ),
						stderr: ( response.errors ?? '' ).replace( ANSI_ESCAPE, '' ),
					};
				} catch ( error ) {
					return {
						exitCode: 1,
						stdout: '',
						stderr: ( error instanceof Error ? error.message : String( error ) ).slice( 0, 4000 ),
					};
				}
			},
		},
		previews: {
			list: snapshotsOf,
			create: ( site ) => wpcom.publishPreview( site.id ),
			update: async ( site, hostname ) => {
				const host = normalizeHostname( hostname );
				const existing = ( await wpcom.getSnapshots() ).find( ( entry ) => entry.url === host );
				if ( ! existing ) {
					throw new Error( `No preview site "${ host }". List them with preview_list.` );
				}
				if ( isSnapshotExpired( existing ) ) {
					throw new Error( `The preview site "${ host }" has expired.` );
				}
				return wpcom.publishPreview( site.id, host );
			},
			delete: ( hostname ) => wpcom.deleteSnapshot( normalizeHostname( hostname ) ),
		},
		remoteHosts: { wpcom: wpcomHost },
		sync: {
			connectedSites: async ( site ) =>
				( await auth.token() )
					? ( await wpcom.getConnectedSites( site.id ) ).map( ( remote ) => ( {
							provider: 'wpcom' as const,
							site: remote,
					  } ) )
					: [],
			push: async ( site, options, remoteSite ): Promise< SyncSite > => {
				const remote = await findRemoteSite( site, remoteSite );
				await wpcom.push( site.id, remote.id, { optionsToSync: parseSyncOptions( options ) } );
				return remote;
			},
			pull: async ( site, options, remoteSite ): Promise< SyncSite > => {
				const remote = await findRemoteSite( site, remoteSite );
				await wpcom.pull( site.id, remote.id, { optionsToSync: parseSyncOptions( options ) } );
				return remote;
			},
		},
		imageGenerator: async () => {
			const token = ( await auth.token() )?.accessToken;
			const generateImages = getProviderServices( 'wpcom' ).ai!.generateImages!;
			return token
				? ( requests, onResult ) => generateImages( { token }, requests, onResult )
				: undefined;
		},
		tracks: { record: async () => {} },
		path,
		files,
		pages,
		saveImage: async ( bytes, name, mimeType ) => {
			const file = `/images/${ name }`;
			memory.set( file, bytes );
			return {
				path: file,
				url: await readBlobAsDataUrl( new Blob( [ bytes as BlobPart ], { type: mimeType } ) ),
			};
		},
	};
}
