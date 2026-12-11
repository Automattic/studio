import { createHash, createPrivateKey, hkdfSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { wpcomClient } from './api';
import type { SshConnection } from '../ssh/shell';

// The host key every gateway of ssh.wp.com shares.
const HOST_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEKFSysgfpefV2K8pKJH/CJnLagw9IztP/SYdg5kxlmr';

// WordPress.com removes the key two hours after Studio last sent it.
const RENEW_EVERY_MS = 30 * 60 * 1000;
const KEY_CHANGE_WAIT_MS = 60 * 1000;

// A string as SSH encodes it: its length as a big-endian uint32, then its bytes.
function sshString( value: Buffer | string ): Buffer {
	const bytes = Buffer.from( value );
	const length = Buffer.alloc( 4 );
	length.writeUInt32BE( bytes.length );
	return Buffer.concat( [ length, bytes ] );
}

// The Ed25519 key pair of a seed in OpenSSH's own formats, which `ssh` reads on every platform, and
// the fingerprint WordPress.com knows the key by.
function generateKey( seed: Buffer ): { privateKey: string; publicKey: string; sha256: string } {
	// PKCS #8 holds an Ed25519 seed after a fixed header.
	const pkcs8 = Buffer.concat( [ Buffer.from( '302e020100300506032b657004220420', 'hex' ), seed ] );
	const jwk = createPrivateKey( { key: pkcs8, format: 'der', type: 'pkcs8' } ).export( {
		format: 'jwk',
	} );
	const publicKey = Buffer.from( jwk.x!, 'base64url' );
	const blob = Buffer.concat( [ sshString( 'ssh-ed25519' ), sshString( publicKey ) ] );
	const check = randomBytes( 4 );
	const secret = [
		check,
		check,
		blob,
		sshString( Buffer.concat( [ seed, publicKey ] ) ),
		sshString( 'WordPress Studio' ),
	];
	const length = Buffer.concat( secret ).length;
	secret.push(
		Buffer.from( Array.from( { length: ( 8 - ( length % 8 ) ) % 8 }, ( _, i ) => i + 1 ) )
	);
	const body = Buffer.concat( [
		Buffer.from( 'openssh-key-v1\0' ),
		sshString( 'none' ),
		sshString( 'none' ),
		sshString( '' ),
		Buffer.from( [ 0, 0, 0, 1 ] ),
		sshString( blob ),
		sshString( Buffer.concat( secret ) ),
	] );
	return {
		privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${ body
			.toString( 'base64' )
			.match( /.{1,70}/g )!
			.join( '\n' ) }\n-----END OPENSSH PRIVATE KEY-----\n`,
		publicKey: `ssh-ed25519 ${ blob.toString( 'base64' ) }`,
		sha256: `SHA256:${ createHash( 'sha256' )
			.update( blob )
			.digest( 'base64' )
			.replace( /=+$/, '' ) }`,
	};
}

interface StudioSshKey {
	ssh_user: string;
	host: string;
	port: number;
}

function errorCode( error: unknown ): unknown {
	return error instanceof Error && 'code' in error ? error.code : undefined;
}

// WordPress.com changes one of an account's keys at a time, and refuses another change meanwhile:
// two chats that start together, or one that ends as a push starts. Attaching a key also fails on
// its side now and then, mostly when two arrive together, and works when sent again.
async function keyChange< T >( change: () => Promise< T > ): Promise< T > {
	const deadline = Date.now() + KEY_CHANGE_WAIT_MS;
	for (;;) {
		try {
			return await change();
		} catch ( error ) {
			const again =
				errorCode( error ) === 'ssh_keys_locked' ||
				( error instanceof Error && 'statusCode' in error && Number( error.statusCode ) >= 500 );
			if ( ! again || Date.now() > deadline ) {
				throw error;
			}
		}
		await sleep( 500 + Math.random() * 1000 );
	}
}

/**
 * How this computer reaches a site over SSH: gives the site a key, turning SSH on for the site when
 * it's off, and sends the key again while the connection is open, since WordPress.com removes it two
 * hours after it last got it. Resolves to undefined when the site's plan has no SSH.
 *
 * A push gets a key of its own, which disposing removes from the site. With `keep`, for the turns of
 * a chat, the key is this sign-in's for the site, the same every time, and disposing leaves it there:
 * WordPress.com takes seconds to add a key and fails now and then, but answers at once for one the
 * site has, and turns that run together share the key without one taking it from another.
 */
export async function openSiteSsh(
	token: string,
	siteId: number,
	{ keep = false }: { keep?: boolean } = {}
): Promise< ( SshConnection & AsyncDisposable ) | undefined > {
	const { req } = wpcomClient( token );
	const key = generateKey(
		keep
			? Buffer.from(
					hkdfSync( 'sha256', token, '', `WordPress Studio SSH key, site ${ siteId }`, 32 )
			  )
			: randomBytes( 32 )
	);
	const route = { path: `/sites/${ siteId }/studio-app/ssh-key`, apiNamespace: 'wpcom/v2' };
	const addKey = (): Promise< StudioSshKey > =>
		keyChange( () => req.post( route, { key: key.publicKey, label: os.hostname() } ) );
	const removeKey = () =>
		keyChange( () => req.post( { ...route, method: 'DELETE' }, { sha256: key.sha256 }, {} ) ).catch(
			() => undefined
		);
	let added: StudioSshKey;
	try {
		added = await addKey().catch( async ( error ) => {
			if ( errorCode( error ) !== 'ssh_access_disabled' ) {
				throw error;
			}
			await req.post(
				{ path: `/sites/${ siteId }/hosting/ssh-access`, apiNamespace: 'wpcom/v2' },
				{ setting: 'ssh' }
			);
			return addKey();
		} );
	} catch ( error ) {
		if ( errorCode( error ) === 'ssh_feature_missing' ) {
			return undefined;
		}
		// WordPress.com can have kept the key before it failed.
		if ( ! keep ) {
			await removeKey();
		}
		throw error;
	}
	const { ssh_user: user, host, port } = added;

	const dir = await mkdtemp( path.join( os.tmpdir(), 'studio-wpcom-ssh-' ) );
	const identity = { key: path.join( dir, 'key' ), knownHosts: path.join( dir, 'known_hosts' ) };
	await writeFile( identity.key, key.privateKey, { mode: 0o600 } );
	await writeFile(
		identity.knownHosts,
		`${ port === 22 ? host : `[${ host }]:${ port }` } ${ HOST_KEY }\n`
	);
	// Sending the key again restarts its two hours. After this computer slept through them,
	// WordPress.com adds it anew, which can be under another SSH user.
	const renewal = setInterval( () => {
		addKey().then(
			( renewed ) => {
				connection.destination = `${ renewed.ssh_user }@${ renewed.host }`;
			},
			() => undefined
		);
	}, RENEW_EVERY_MS );
	renewal.unref();
	const connection = {
		destination: `${ user }@${ host }`,
		...( port === 22 ? {} : { port } ),
		path: '/srv/htdocs',
		php: 'php',
		contentDir: '/srv/htdocs/wp-content',
		identity,
		async [ Symbol.asyncDispose ]() {
			clearInterval( renewal );
			await rm( dir, { recursive: true, force: true } );
			// The key expires anyway.
			if ( ! keep ) {
				await removeKey();
			}
		},
	};
	return connection;
}
