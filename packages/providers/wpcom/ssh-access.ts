import { __ } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { wpcomClient } from './api';
import type { SshConnection } from '../ssh/script';

// The host key every gateway of ssh.wp.com shares.
export const SSH_HOST_KEY =
	'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEKFSysgfpefV2K8pKJH/CJnLagw9IztP/SYdg5kxlmr';

const KEY_CHANGE_WAIT_MS = 60 * 1000;

// Where a site's key signs in.
export interface SiteSshAddress {
	user: string;
	host: string;
	port: number;
}

// A raw Ed25519 public key as the line OpenSSH reads: the key type, then the base64 of the type and
// the key, each after its length as a big-endian uint32.
export function sshPublicKey( raw: Uint8Array ): string {
	const type = new TextEncoder().encode( 'ssh-ed25519' );
	const blob = new Uint8Array( 8 + type.length + raw.length );
	const view = new DataView( blob.buffer );
	view.setUint32( 0, type.length );
	blob.set( type, 4 );
	view.setUint32( 4 + type.length, raw.length );
	blob.set( raw, 8 + type.length );
	return `ssh-ed25519 ${ btoa( String.fromCharCode( ...blob ) ) }`;
}

// Where WordPress.com keeps a site on its server, for a key that signs in at `address`.
export function siteSshConnection( { user, host, port }: SiteSshAddress ): SshConnection {
	return {
		destination: `${ user }@${ host }`,
		...( port === 22 ? {} : { port } ),
		path: '/srv/htdocs',
		php: 'php',
		contentDir: '/srv/htdocs/wp-content',
	};
}

function errorCode( error: unknown ): unknown {
	return error instanceof Error && 'code' in error ? error.code : undefined;
}

// WordPress.com changes one of an account's keys at a time, and refuses another change meanwhile:
// two chats that start together, or a chat and a push. Attaching a key also fails on its side now
// and then, mostly when two arrive together, and works when sent again.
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
		await new Promise( ( resolve ) => setTimeout( resolve, 500 + Math.random() * 1000 ) );
	}
}

// Sends the site a public key (`ssh-ed25519 AAAA…`), which WordPress.com removes two hours after it
// last got it: sending it again restarts them, and answers at once.
export async function sendSiteSshKey(
	token: string,
	siteId: number,
	publicKey: string,
	label: string
): Promise< SiteSshAddress > {
	const {
		ssh_user: user,
		host,
		port,
	}: { ssh_user: string; host: string; port: number } = await keyChange( () =>
		wpcomClient( token ).req.post(
			{ path: `/sites/${ siteId }/studio-app/ssh-key`, apiNamespace: 'wpcom/v2' },
			{ key: publicKey, label }
		)
	);
	return { user, host, port };
}

// Gives the site a public key, turning SSH on for the site when it's off. Resolves to undefined when
// the site's plan has no SSH.
export async function attachSiteSshKey(
	token: string,
	siteId: number,
	publicKey: string,
	label: string
): Promise< SiteSshAddress | undefined > {
	try {
		return await sendSiteSshKey( token, siteId, publicKey, label ).catch( async ( error ) => {
			if ( errorCode( error ) !== 'ssh_access_disabled' ) {
				throw error;
			}
			await wpcomClient( token ).req.post(
				{ path: `/sites/${ siteId }/hosting/ssh-access`, apiNamespace: 'wpcom/v2' },
				{ setting: 'ssh' }
			);
			return sendSiteSshKey( token, siteId, publicKey, label );
		} );
	} catch ( error ) {
		if ( errorCode( error ) === 'ssh_feature_missing' ) {
			return undefined;
		}
		if ( errorCode( error ) === 'rest_cannot_view' ) {
			throw new RemoteSiteError(
				__(
					'WordPress Studio can’t access this site. It may have been deleted, or your access may have changed.'
				),
				'rest_cannot_view',
				{ cause: error }
			);
		}
		throw error;
	}
}
