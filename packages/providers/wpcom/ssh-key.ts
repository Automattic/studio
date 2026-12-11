import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { wpcomClient } from './api';
import type { SshConnection } from '../ssh/shell';

// The host key every gateway of ssh.wp.com shares.
const HOST_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEKFSysgfpefV2K8pKJH/CJnLagw9IztP/SYdg5kxlmr';

// A string as SSH encodes it: its length as a big-endian uint32, then its bytes.
function sshString( value: Buffer | string ): Buffer {
	const bytes = Buffer.from( value );
	const length = Buffer.alloc( 4 );
	length.writeUInt32BE( bytes.length );
	return Buffer.concat( [ length, bytes ] );
}

// An Ed25519 key pair in OpenSSH's own formats, which `ssh` reads on every platform.
function generateKey(): { privateKey: string; publicKey: string } {
	const jwk = generateKeyPairSync( 'ed25519' ).privateKey.export( { format: 'jwk' } );
	const seed = Buffer.from( jwk.d!, 'base64url' );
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
	};
}

interface StudioSshKey {
	sha256: string;
	ssh_user: string;
	host: string;
	port: number;
}

function errorCode( error: unknown ): unknown {
	return error instanceof Error && 'error' in error ? error.error : undefined;
}

/**
 * How this computer reaches a site over SSH, for one push: gives the site a new key, which
 * WordPress.com removes on its own a while after the push, and turns SSH on for the site when it's
 * off. Resolves to undefined when the site's plan has no SSH. Disposing removes the key from the
 * site and this computer.
 */
export async function openSiteSsh(
	token: string,
	siteId: number
): Promise< ( SshConnection & AsyncDisposable ) | undefined > {
	const { req } = wpcomClient( token );
	const key = generateKey();
	const route = { path: `/sites/${ siteId }/studio-app/ssh-key`, apiNamespace: 'wpcom/v2' };
	const addKey = (): Promise< StudioSshKey > =>
		req.post( route, { key: key.publicKey, label: os.hostname() } );
	let added: StudioSshKey;
	try {
		added = await addKey();
	} catch ( error ) {
		if ( errorCode( error ) === 'ssh_feature_missing' ) {
			return undefined;
		}
		if ( errorCode( error ) !== 'ssh_access_disabled' ) {
			throw error;
		}
		await req.post(
			{ path: `/sites/${ siteId }/hosting/ssh-access`, apiNamespace: 'wpcom/v2' },
			{ setting: 'ssh' }
		);
		added = await addKey();
	}
	const { sha256, ssh_user: user, host, port } = added;

	const dir = await mkdtemp( path.join( os.tmpdir(), 'studio-wpcom-ssh-' ) );
	const identity = { key: path.join( dir, 'key' ), knownHosts: path.join( dir, 'known_hosts' ) };
	await writeFile( identity.key, key.privateKey, { mode: 0o600 } );
	await writeFile(
		identity.knownHosts,
		`${ port === 22 ? host : `[${ host }]:${ port }` } ${ HOST_KEY }\n`
	);
	return {
		destination: `${ user }@${ host }`,
		...( port === 22 ? {} : { port } ),
		path: '/srv/htdocs',
		php: 'php',
		contentDir: '/srv/htdocs/wp-content',
		identity,
		async [ Symbol.asyncDispose ]() {
			await rm( dir, { recursive: true, force: true } );
			// The key expires anyway.
			await req.post( { ...route, method: 'DELETE' }, { sha256 }, {} ).catch( () => undefined );
		},
	};
}
