import {
	attachSiteSshKey,
	openLiveSite,
	purgeEdgeCacheOnClose,
	siteSshConnection,
	SSH_HOST_KEY,
	sshPublicKey,
	type LiveShell,
	type RunOptions,
} from '@studio/providers/wpcom/browser';
import { edgeTicket } from './service';
import { loadSshClient, type SshModule } from './ssh-client';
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

/**
 * Opens a WordPress.com site on its server, as the Node agent does over the system's `ssh`: here
 * the SSH client runs in this browser, through the relay that reaches ssh.wp.com. Resolves to
 * undefined when the site's plan has no SSH.
 */
export async function openSite(
	token: string,
	site: { id: number; url: string },
	wpCli: WpCliAsset
): Promise< LiveSiteAccess | undefined > {
	const key = await deviceKey();
	const publicKey = new Uint8Array( await crypto.subtle.exportKey( 'raw', key.publicKey ) );
	// One of the account's keys by its label, so each browser has its own.
	const label = `WordPress Studio (${ sshPublicKey( publicKey ).slice( -8 ) })`;
	const address = await attachSiteSshKey( token, site.id, sshPublicKey( publicKey ), label );
	if ( ! address ) {
		return undefined;
	}
	const { ticket, edgeUrl } = await edgeTicket();
	sshModule ??= loadSshClient();
	sshModule.catch( () => ( sshModule = undefined ) );
	const relay = new URL( '/relay', edgeUrl.replace( /^http/, 'ws' ) );
	relay.searchParams.set( 'ticket', ticket );
	const connect = async () =>
		( await sshModule! ).connect( {
			url: relay.href,
			user: address.user,
			hostKey: SSH_HOST_KEY,
			publicKey,
			sign: async ( data ) =>
				new Uint8Array( await crypto.subtle.sign( KEY, key.privateKey, data as BufferSource ) ),
		} );
	// WordPress.com now and then drops a connection as it opens: the second one holds.
	const client = await connect().catch( ( error ) => {
		if ( String( error?.message ).startsWith( 'connection:' ) ) {
			return connect();
		}
		throw error;
	} );

	const exec = async ( command: string, options: RunOptions = {} ) => {
		const writer = options.stdout?.getWriter();
		try {
			const result = await client.exec( command, {
				stdin: options.stdin && ( await readAll( options.stdin ) ),
				onStdout: writer && ( ( chunk ) => void writer.write( chunk ) ),
				signal: options.signal,
			} );
			return {
				exitCode: result.exitCode,
				stdout: text( result.stdout ),
				stderr: text( result.stderr ),
			};
		} finally {
			await writer?.close().catch( () => undefined );
		}
	};
	const shell: LiveShell = {
		ssh: {
			exec,
			run: async ( command, options ) => {
				const result = await exec( command, options );
				if ( result.exitCode !== 0 ) {
					throw new Error( result.stderr.trim() || `The command ended with ${ result.exitCode }.` );
				}
				return result.stdout;
			},
			close: async () => client.close(),
		},
		wpCli: { name: wpCli.name, content: () => readAsset( wpCli ) },
	};
	return purgeEdgeCacheOnClose(
		await openLiveSite( siteSshConnection( address ), site.url, shell )
	);
}
