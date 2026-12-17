import {
	attachSiteSshKey,
	KEPT_IDLE_SECONDS,
	liveSiteOver,
	openServerShell,
	prepareWpCli,
	purgeEdgeCacheOnClose,
	sendSiteSshKey,
	ServerShellClosed,
	shellQuote,
	siteSshConnection,
	SSH_HOST_KEY,
	sshPublicKey,
	type LiveShell,
	type RunOptions,
	type ServerShell,
	type SiteSshAddress,
} from '@studio/providers/wpcom/browser';
import { openSiteOverSandboxMcp, sandboxMcpEnabled } from './sandbox-mcp';
import { edgeTicket } from './service';
import { loadSshClient, type SshClient, type SshModule } from './ssh-client';
import { kvGet, kvSet } from './store';
import type { LiveSiteAccess } from '@studio/providers';

const DEVICE_KEY = 'ssh-device-key';

// A file the app serves for sites' servers, such as Studio's WP-CLI: its name, which carries the
// start of its hash, and where its bytes are.
export interface WpCliAsset {
	name: string;
	url: string;
}

let sshModule: Promise< SshModule > | undefined;

// A key as its bytes, for a browser that can't store the key itself.
interface KeyBytes {
	pkcs8: Uint8Array;
	raw: Uint8Array;
}

const KEY = 'Ed25519';

async function importKey( { pkcs8, raw }: KeyBytes ): Promise< CryptoKeyPair > {
	const [ privateKey, publicKey ] = await Promise.all( [
		crypto.subtle.importKey( 'pkcs8', pkcs8 as BufferSource, KEY, false, [ 'sign' ] ),
		crypto.subtle.importKey( 'raw', raw as BufferSource, KEY, true, [ 'verify' ] ),
	] );
	return { privateKey, publicKey };
}

// This browser's SSH key. The browser keeps the private half where no script can read it out,
// this app's included: it only signs. A browser that can't store a key from a shared worker
// keeps its bytes.
async function deviceKey(): Promise< CryptoKeyPair > {
	const stored = await kvGet< CryptoKeyPair | KeyBytes >( DEVICE_KEY );
	if ( stored ) {
		return 'pkcs8' in stored ? importKey( stored ) : stored;
	}
	const generate = ( extractable: boolean ) =>
		crypto.subtle.generateKey( KEY, extractable, [ 'sign', 'verify' ] ) as Promise< CryptoKeyPair >;
	const pair = await generate( false );
	try {
		await kvSet( DEVICE_KEY, pair );
		return pair;
	} catch {
		const open = await generate( true );
		const bytes: KeyBytes = {
			pkcs8: new Uint8Array( await crypto.subtle.exportKey( 'pkcs8', open.privateKey ) ),
			raw: new Uint8Array( await crypto.subtle.exportKey( 'raw', open.publicKey ) ),
		};
		await kvSet( DEVICE_KEY, bytes );
		return importKey( bytes );
	}
}

async function readAll( input: Uint8Array | ReadableStream< Uint8Array > ): Promise< Uint8Array > {
	return input instanceof Uint8Array
		? input
		: new Uint8Array( await new Response( input ).arrayBuffer() );
}

const text = ( bytes: Uint8Array ) => new TextDecoder().decode( bytes );
const hex = ( byte: number ) => byte.toString( 16 ).padStart( 2, '0' );

// The bytes of a file the app serves for sites' servers.
export async function readAsset( asset: WpCliAsset ): Promise< Uint8Array > {
	const response = await fetch( asset.url );
	const bytes = new Uint8Array( await response.arrayBuffer() );
	const digest = new Uint8Array( await crypto.subtle.digest( 'SHA-256', bytes ) );
	const hash = Array.from( digest, hex ).join( '' );
	// The name carries the start of the file's hash: an error page doesn't match it.
	if ( ! response.ok || ! asset.name.includes( hash.slice( 0, 12 ) ) ) {
		throw new Error( 'WordPress Studio couldn’t load one of its own files. Reload and try again.' );
	}
	return bytes;
}

// WordPress.com refuses a site's server after making the site: for a moment, or a minute or two.
export async function openNewSite(
	open: () => Promise< LiveSiteAccess | undefined >,
	{ wait = 300_000, pause = 3000 } = {}
): Promise< LiveSiteAccess | undefined > {
	const deadline = Date.now() + wait;
	for (;;) {
		const access = await open().catch( ( error ) => {
			if ( error?.code !== 'rest_cannot_view' || Date.now() > deadline ) {
				throw error;
			}
			return undefined;
		} );
		if ( access || Date.now() > deadline ) {
			return access;
		}
		await new Promise( ( resolve ) => setTimeout( resolve, pause ) );
	}
}

// Stdin past this goes to a session of its own: the server's shell reads it far slower.
const SHELL_STDIN_LIMIT = 32 * 1024;

// A site's connection, which its chats and its preview share. It stays open after they close it,
// for the next one, until it has gone unused for 10 minutes.
interface Connection {
	address: SiteSshAddress;
	client: SshClient;
	// The server's shell, which runs commands without a session each, or undefined when the server
	// or this SSH client can't keep one.
	shell?: Promise< ServerShell | undefined >;
	// Studio's WP-CLI on the server, as `prepareWpCli` left it.
	prepared?: Promise< { name: string; drafts: string } >;
	users: number;
	idle?: ReturnType< typeof setTimeout >;
	closed: boolean;
}

const connections = new Map<
	number,
	{ opening: Promise< Connection | undefined >; open: boolean }
>();

function close( connection: Connection ) {
	connection.closed = true;
	clearTimeout( connection.idle );
	void connection.shell?.then( ( shell ) => shell?.close() );
	connection.client.close();
}

/** Closes the connection kept for a site, or for every site: a site that was removed, a sign-out. */
export function closeSites( siteId?: number ) {
	for ( const [ id, { opening } ] of connections ) {
		if ( siteId === undefined || id === siteId ) {
			connections.delete( id );
			void opening
				.then( ( connection ) => connection && close( connection ) )
				.catch( () => undefined );
		}
	}
}

// Development only: a second public key, such as a wpcom sandbox's, that the app sends each site along
// with its own, so the sandbox can reach the same site while the app keeps the key alive. Set
// VITE_DEV_EXTRA_SSH_KEY in apps/ui/.env.local. Production builds drop this: import.meta.env.DEV is false.
function sendDevExtraSshKey( token: string, siteId: number ): void {
	const env = ( import.meta as unknown as { env?: Record< string, string | boolean | undefined > } )
		.env;
	const extraKey = env?.DEV ? env.VITE_DEV_EXTRA_SSH_KEY : undefined;
	if ( typeof extraKey !== 'string' || ! extraKey.trim() ) {
		return;
	}
	// This runs in the shared worker, whose console isn't the page's: the dev server logs the result too.
	const report = ( line: string ) => {
		// eslint-disable-next-line no-console
		console.info( line );
		void fetch( '/__dev/sandbox-mcp-log', { method: 'POST', body: line } ).catch( () => undefined );
	};
	sendSiteSshKey( token, siteId, extraKey.trim(), 'sandbox' ).then(
		( { user, host } ) =>
			report( `[dev] sandbox SSH key on site ${ siteId }: ${ user }@${ host }` ),
		( error ) =>
			report(
				`[dev] sandbox SSH key on site ${ siteId } failed: ${
					error instanceof Error ? error.message : String( error )
				}`
			)
	);
}

// Signs in to the site's server, through the relay that reaches ssh.wp.com. Resolves to undefined
// when the site's plan has no SSH.
async function connect( token: string, siteId: number ): Promise< Connection | undefined > {
	const key = await deviceKey();
	const publicKey = new Uint8Array( await crypto.subtle.exportKey( 'raw', key.publicKey ) );
	// One of the account's keys by its label, so each browser has its own.
	const label = `WordPress Studio (${ sshPublicKey( publicKey ).slice( -8 ) })`;
	sshModule ??= loadSshClient();
	sshModule.catch( () => ( sshModule = undefined ) );
	const [ address, { ticket, edgeUrl }, ssh ] = await Promise.all( [
		attachSiteSshKey( token, siteId, sshPublicKey( publicKey ), label ),
		edgeTicket(),
		sshModule,
	] );
	if ( ! address ) {
		return undefined;
	}
	sendDevExtraSshKey( token, siteId );
	const relay = new URL( '/relay', edgeUrl.replace( /^http/, 'ws' ) );
	relay.searchParams.set( 'ticket', ticket );
	const open = () =>
		ssh.connect( {
			url: relay.href,
			user: address.user,
			hostKey: SSH_HOST_KEY,
			publicKey,
			sign: async ( data ) =>
				new Uint8Array( await crypto.subtle.sign( KEY, key.privateKey, data as BufferSource ) ),
		} );
	// WordPress.com now and then drops a connection as it opens: the second one holds.
	const client = await open().catch( ( error ) => {
		if ( String( error?.message ).startsWith( 'connection:' ) ) {
			return open();
		}
		throw error;
	} );
	const connection: Connection = { address, client, users: 0, closed: false };
	void client.closed?.then( () => ( connection.closed = true ) );
	return connection;
}

// The site's kept connection, or a new one when there's none or it dropped. `onConnecting` runs
// when this signs in, or waits for another chat that does.
async function connectionOf(
	token: string,
	siteId: number,
	onConnecting?: () => void
): Promise< Connection | undefined > {
	if ( sandboxMcpEnabled() ) {
		throw new Error(
			'[dev] The browser SSH client is off: VITE_DEV_SANDBOX_MCP=1 sends site access through the sandbox MCP.'
		);
	}
	for (;;) {
		const kept = connections.get( siteId );
		if ( ! kept ) {
			break;
		}
		if ( ! kept.open ) {
			onConnecting?.();
		}
		const connection = await kept.opening.catch( () => undefined );
		// An SSH client that can't say when its connection ends is asked for a command.
		if (
			connection &&
			! connection.closed &&
			( connection.client.closed ||
				( await connection.client.exec( 'true' ).catch( () => undefined ) ) )
		) {
			return connection;
		}
		if ( connections.get( siteId ) === kept ) {
			connections.delete( siteId );
		}
	}
	onConnecting?.();
	const kept = { opening: connect( token, siteId ), open: false };
	connections.set( siteId, kept );
	const drop = () => connections.get( siteId ) === kept && connections.delete( siteId );
	return kept.opening.then(
		( connection ) => {
			kept.open = true;
			if ( ! connection ) {
				drop();
			}
			return connection;
		},
		( error ) => {
			drop();
			throw error;
		}
	);
}

function shellOf( connection: Connection ): Promise< ServerShell | undefined > {
	const { client } = connection;
	if ( ! client.start ) {
		return Promise.resolve( undefined );
	}
	if ( ! connection.shell ) {
		let opened = false;
		const shell: Connection[ 'shell' ] = openServerShell( ( script, io ) =>
			client.start!( `sh -c ${ shellQuote( script ) }`, {
				onOutput: io.onOutput,
				onEnd: () => {
					io.onEnd();
					// One that ran and ended is started again; one that never ran is not.
					if ( opened && connection.shell === shell ) {
						connection.shell = undefined;
					}
				},
			} )
		).then(
			( server ) => {
				opened = true;
				return server;
			},
			() => undefined
		);
		connection.shell = shell;
	}
	return connection.shell;
}

async function run( connection: Connection, command: string, options: RunOptions ) {
	const stdin = options.stdin && ( await readAll( options.stdin ) );
	const writer = options.stdout?.getWriter();
	try {
		const shell =
			stdin && stdin.length > SHELL_STDIN_LIMIT ? undefined : await shellOf( connection );
		if ( shell ) {
			const result = await shell.run( command, { stdin, signal: options.signal } );
			if ( writer && result.stdout.length ) {
				await writer.write( result.stdout );
			}
			return { ...result, stdout: writer ? '' : text( result.stdout ) };
		}
		const result = await connection.client.exec( command, {
			stdin,
			onStdout: writer && ( ( chunk ) => void writer.write( chunk ) ),
			signal: options.signal,
		} );
		return {
			exitCode: result.exitCode,
			stdout: text( result.stdout ),
			stderr: text( result.stderr ),
		};
	} catch ( error ) {
		if (
			! ( error instanceof ServerShellClosed ) &&
			String( ( error as Error )?.message ).startsWith( 'connection:' )
		) {
			connection.closed = true;
		}
		throw error;
	} finally {
		await writer?.close().catch( () => undefined );
	}
}

/**
 * Opens a WordPress.com site on its server, as the Node agent does over the system's `ssh`: here
 * the SSH client runs in this browser, on the connection the site's chats share and keep between
 * turns. Resolves to undefined when the site's plan has no SSH. `onConnecting` runs when opening
 * signs in to the server, rather than finding the connection still open.
 */
export async function openSite(
	token: string,
	site: { id: number; url: string },
	wpCli: WpCliAsset,
	onConnecting?: () => void
): Promise< LiveSiteAccess | undefined > {
	if ( sandboxMcpEnabled() ) {
		return openSiteOverSandboxMcp( token, site );
	}
	const hold = ( connection: Connection ) => {
		connection.users += 1;
		clearTimeout( connection.idle );
		return connection;
	};
	const first = await connectionOf( token, site.id, onConnecting );
	if ( ! first ) {
		return undefined;
	}
	let held = hold( first );
	let reconnecting: Promise< Connection > | undefined;
	// The connection for the next command: a new one once the held one dropped.
	const current = async () => {
		if ( ! held.closed ) {
			return held;
		}
		reconnecting ??= connectionOf( token, site.id )
			.then( ( connection ) => {
				if ( ! connection ) {
					throw new Error( 'The connection to the site’s server closed.' );
				}
				held = hold( connection );
				return connection;
			} )
			.finally( () => ( reconnecting = undefined ) );
		return reconnecting;
	};
	const exec = async ( command: string, options: RunOptions = {} ) =>
		run( await current(), command, options );
	const ssh: LiveShell[ 'ssh' ] = {
		exec,
		run: async ( command, options ) => {
			const result = await exec( command, options );
			if ( result.exitCode !== 0 ) {
				throw new Error(
					result.stderr.trim() ||
						result.stdout.trim() ||
						`The command ended with ${ result.exitCode }.`
				);
			}
			return result.stdout;
		},
		close: async () => {
			const connection = held;
			connection.users -= 1;
			if ( connection.users === 0 && ! connection.closed ) {
				connection.idle = setTimeout( () => close( connection ), KEPT_IDLE_SECONDS * 1000 );
			}
		},
	};
	try {
		const prepare = () =>
			( held.prepared ??= prepareWpCli( ssh, siteSshConnection( held.address ), {
				name: wpCli.name,
				content: () => readAsset( wpCli ),
			} ) );
		const prepared = await prepare().catch( ( error ) => {
			held.prepared = undefined;
			throw error;
		} );
		return purgeEdgeCacheOnClose(
			liveSiteOver( siteSshConnection( held.address ), site.url, ssh, prepared )
		);
	} catch ( error ) {
		await ssh.close();
		throw error;
	}
}
