import { createPrivateKey, hkdfSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	attachSiteSshKey,
	sendSiteSshKey,
	siteSshConnection,
	sshPublicKey,
	SSH_HOST_KEY,
} from './ssh-access';
import { restrictWindowsFolder } from '../ssh/private-folder';
import type { SshConnection } from '../ssh/shell';

// WordPress.com removes the key two hours after Studio last sent it.
const RENEW_EVERY_MS = 30 * 60 * 1000;

// A string as SSH encodes it: its length as a big-endian uint32, then its bytes.
function sshString( value: Buffer | string ): Buffer {
	const bytes = Buffer.from( value );
	const length = Buffer.alloc( 4 );
	length.writeUInt32BE( bytes.length );
	return Buffer.concat( [ length, bytes ] );
}

// The Ed25519 key pair of a seed in OpenSSH's own formats, which `ssh` reads on every platform.
function generateKey( seed: Buffer ): { privateKey: string; publicKey: string } {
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
	const encodedBody = body
		.toString( 'base64' )
		.match( /.{1,70}/g )!
		.join( '\n' );
	return {
		privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${ encodedBody }\n-----END OPENSSH PRIVATE KEY-----\n`,
		publicKey: sshPublicKey( publicKey ),
	};
}

/**
 * How this computer reaches a site over SSH: gives the site a key, turning SSH on for the site when
 * it's off, and sends the key again while the connection is open, since WordPress.com removes it two
 * hours after it last got it. Resolves to undefined when the site's plan has no SSH.
 *
 * The key is this sign-in's for the site, the same every time, and disposing leaves it there:
 * WordPress.com takes seconds to add a key and fails now and then, but answers at once for one the
 * site has, and a push and the chats that run together share the key without one taking it from
 * another.
 */
export async function openSiteSsh(
	token: string,
	siteId: number
): Promise< ( SshConnection & AsyncDisposable ) | undefined > {
	const key = generateKey(
		Buffer.from( hkdfSync( 'sha256', token, '', `WordPress Studio SSH key, site ${ siteId }`, 32 ) )
	);
	const label = os.hostname();
	const address = await attachSiteSshKey( token, siteId, key.publicKey, label );
	if ( ! address ) {
		return undefined;
	}
	const { host, port } = address;

	const dir = await mkdtemp( path.join( os.tmpdir(), 'studio-wpcom-ssh-' ) );
	if ( process.platform === 'win32' ) {
		// When it can't, ssh refuses the key if others can read it, and says so.
		await restrictWindowsFolder( dir );
	}
	const identity = { key: path.join( dir, 'key' ), knownHosts: path.join( dir, 'known_hosts' ) };
	await writeFile( identity.key, key.privateKey, { mode: 0o600 } );
	await writeFile(
		identity.knownHosts,
		`${ port === 22 ? host : `[${ host }]:${ port }` } ${ SSH_HOST_KEY }\n`
	);
	// Sending the key again restarts its two hours. After this computer slept through them,
	// WordPress.com adds it anew, which can be under another SSH user.
	const renewal = setInterval( () => {
		sendSiteSshKey( token, siteId, key.publicKey, label ).then(
			( renewed ) => {
				connection.destination = `${ renewed.user }@${ renewed.host }`;
			},
			() => undefined
		);
	}, RENEW_EVERY_MS );
	renewal.unref();
	const connection = {
		...siteSshConnection( address ),
		identity,
		async [ Symbol.asyncDispose ]() {
			clearInterval( renewal );
			await rm( dir, { recursive: true, force: true } );
		},
	};
	return connection;
}
