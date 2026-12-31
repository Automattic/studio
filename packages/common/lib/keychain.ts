import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { getConfigDirectory } from './well-known-paths';

/**
 * The system's credential store: the macOS keychain, Windows Credential Manager or a Linux Secret
 * Service. The Desktop app and every CLI, whichever Node runs it, read the same entries.
 */
export interface Keychain {
	read( name: string ): Promise< string | undefined >;
	write( name: string, value: string ): Promise< void >;
	remove( name: string ): Promise< void >;
}

const SERVICE = 'WordPress Studio';

// A throwaway profile (`DEV_CONFIG_DIR`) keeps entries of its own.
function account( name: string ): string {
	const directory = getConfigDirectory();
	return directory === path.join( os.homedir(), '.studio' ) ? name : `${ name } (${ directory })`;
}

function runSecurity( args: string[], input = '' ) {
	return new Promise< { code: number | null; stdout: string; stderr: string } >(
		( resolve, reject ) => {
			const child = spawn( '/usr/bin/security', args );
			let stdout = '';
			let stderr = '';
			child.stdout.on( 'data', ( data ) => ( stdout += data ) );
			child.stderr.on( 'data', ( data ) => ( stderr += data ) );
			child.on( 'error', reject );
			child.on( 'close', ( code ) => resolve( { code, stdout, stderr } ) );
			// `security` may exit before it reads its input; its exit code says what happened.
			child.stdin.on( 'error', () => undefined );
			child.stdin.end( input );
		}
	);
}

const ITEM_NOT_FOUND = 44;
// `security -i` reads commands in lines of this many bytes, and cuts longer ones short.
const MAX_COMMAND_BYTES = 4096;

function quote( value: string ): string {
	return `"${ value.replace( /[\\"]/g, '\\$&' ) }"`;
}

// Every Node reaches the keychain through Apple's `security` tool, so the item's access list,
// which names that tool, lets each of them in without asking. Values are base64, which `-w`
// prints as is.
const macKeychain: Keychain = {
	async read( name ) {
		const { code, stdout, stderr } = await runSecurity( [
			'find-generic-password',
			'-s',
			SERVICE,
			'-a',
			account( name ),
			'-w',
		] );
		if ( code === ITEM_NOT_FOUND ) {
			return undefined;
		}
		if ( code !== 0 ) {
			throw new Error( `Could not read ${ name } from the keychain: ${ stderr.trim() }` );
		}
		return Buffer.from( stdout.trim(), 'base64' ).toString();
	},
	async write( name, value ) {
		// `-i` takes the command on stdin, keeping the secret out of the process list. `-U` updates
		// the item in place; it leaves the access list alone, which changing would need the
		// user's password.
		const command = [
			'add-generic-password',
			'-U',
			'-s',
			quote( SERVICE ),
			'-a',
			quote( account( name ) ),
			'-w',
			Buffer.from( value ).toString( 'base64' ),
		].join( ' ' );
		if ( Buffer.byteLength( command ) >= MAX_COMMAND_BYTES ) {
			throw new Error( `${ name } is too long for the keychain` );
		}
		const { code, stderr } = await runSecurity( [ '-i' ], `${ command }\n` );
		if ( code !== 0 || stderr.trim() ) {
			throw new Error( `Could not write ${ name } to the keychain: ${ stderr.trim() }` );
		}
	},
	async remove( name ) {
		const { code, stderr } = await runSecurity( [
			'delete-generic-password',
			'-s',
			SERVICE,
			'-a',
			account( name ),
		] );
		if ( code !== 0 && code !== ITEM_NOT_FOUND ) {
			throw new Error( `Could not remove ${ name } from the keychain: ${ stderr.trim() }` );
		}
	},
};

async function loadNativeKeychain(): Promise< Keychain | undefined > {
	// A Secret Service answers on the session bus, which machines without a desktop don't run.
	if ( process.platform === 'linux' && ! process.env.DBUS_SESSION_BUS_ADDRESS ) {
		return undefined;
	}
	let AsyncEntry: typeof import('@napi-rs/keyring').AsyncEntry;
	try {
		( { AsyncEntry } = await import( '@napi-rs/keyring' ) );
	} catch {
		return undefined;
	}
	// Without a Secret Service, Linux would fall back to the kernel keyring, which a restart
	// empties: the config file keeps the secrets instead.
	const entry = ( name: string ) =>
		new AsyncEntry( SERVICE, account( name ), { linux: { store: 'secret-service' } } );
	return {
		async read( name ) {
			const secret = await entry( name ).getSecret();
			return secret ? Buffer.from( secret ).toString() : undefined;
		},
		// Bytes rather than a password, which Windows stores as UTF-16 in a credential's 2,560
		// bytes: an OAuth access token can be longer than half of that.
		async write( name, value ) {
			await entry( name ).setSecret( Buffer.from( value ) );
		},
		async remove( name ) {
			await entry( name ).deleteCredential();
		},
	};
}

let keychain: Promise< Keychain | undefined > | undefined;

/**
 * The keychain secrets go to, or undefined when they stay in the config file: in throwaway
 * profiles (`DEV_CONFIG_DIR`), such as tests', and where there's no keychain to use.
 * `STUDIO_SECRET_STORE` set to `keychain` or `file` decides instead.
 */
export function getKeychain(): Promise< Keychain | undefined > {
	const store = process.env.STUDIO_SECRET_STORE;
	if ( store === 'file' || ( store !== 'keychain' && process.env.DEV_CONFIG_DIR ) ) {
		return Promise.resolve( undefined );
	}
	keychain ??=
		process.platform === 'darwin' ? Promise.resolve( macKeychain ) : loadNativeKeychain();
	return keychain;
}
