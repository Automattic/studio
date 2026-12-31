import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { lstat, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Duplex, PassThrough, Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { __, sprintf } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import { keptConnectionOwner, keptConnectionsFolderPath } from './kept-owner';
import {
	KEPT_IDLE_SECONDS,
	prepareWpCli,
	type RunOptions as ScriptRunOptions,
	type Ssh as ScriptSsh,
	type SshConnection,
	type SshInput,
	type SshResult,
	type WpCliPhar,
} from './script';
import { shellServer } from './shell-server';
import type { SshTarget } from './address';
import { connectKeeper, startKeeper, type Keeper } from './keeper';
import { restrictWindowsFolder, windowsExecutable } from './private-folder';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

export { inSite, shellQuote, syncFolder, wpJson, type SshConnection } from './script';

type SshHost = Omit< SshTarget, 'path' >;

export function requireSingleSite( site: SshConnection ): void {
	if ( site.multisite ) {
		throw new RemoteSiteError(
			__( 'Studio can’t push to or pull from a multisite network yet.' ),
			'ssh_multisite'
		);
	}
}

// Windows ships the OpenSSH client.
export function sshExecutable(): string {
	return windowsExecutable( 'OpenSSH', 'ssh.exe' ) ?? 'ssh';
}

interface ConnectOptions {
	acceptNewHostKey?: boolean;
	// The socket of a shared connection to go through, or to open as its master.
	control?: string;
	master?: boolean;
}

// `remoteCommand` is what the server's login shell gets: `fromStdin` or `oneLine( … )`.
function sshArgs(
	{ destination, port, identity }: SshHost,
	remoteCommand: string | undefined,
	{
		acceptNewHostKey = false,
		compress = false,
		control,
		master = false,
		persist = 300,
		forward,
	}: ConnectOptions & { compress?: boolean; persist?: number; forward?: string }
): string[] {
	// Without a terminal or prompts, a key ssh can't use fails instead of waiting.
	const options = [
		'BatchMode=yes',
		`StrictHostKeyChecking=${ acceptNewHostKey ? 'accept-new' : 'yes' }`,
		'ConnectTimeout=15',
		'ServerAliveInterval=15',
		'ServerAliveCountMax=8',
		'LogLevel=ERROR',
		'RequestTTY=no',
		'RemoteCommand=none',
		'ClearAllForwardings=yes',
		// The server never needs the user's agent or display, which a config may forward everywhere.
		'ForwardAgent=no',
		'ForwardX11=no',
		...( identity
			? [
					`IdentityFile="${ identity.key }"`,
					'IdentitiesOnly=yes',
					`UserKnownHostsFile="${ identity.knownHosts }"`,
					// `IdentitiesOnly` still offers the keys the user's config names.
					'IdentityAgent=none',
					'PubkeyAcceptedKeyTypes=ssh-ed25519',
			  ]
			: [] ),
		...( control
			? [ `ControlPath=${ control }`, `ControlMaster=${ master ? 'yes' : 'no' }` ]
			: [] ),
		// A master closes once it has been idle for `persist` seconds: one a crash left behind, or
		// one kept for the next turn of a chat.
		...( master ? [ `ControlPersist=${ persist }` ] : [] ),
	];
	return [
		'-T',
		...( compress ? [ '-C' ] : [] ),
		...options.flatMap( ( option ) => [ '-o', option ] ),
		...( port ? [ '-p', String( port ) ] : [] ),
		...( forward ? [ '-W', forward ] : [] ),
		'--',
		destination,
		...( remoteCommand ? [ remoteCommand ] : [] ),
	];
}

// ssh exits with 255 when it fails, as PHP does on a fatal error: the command's own 255 comes back
// as 254.
function withExitCode( command: string ): string {
	return `(\n${ command }\n)\nstatus=$?\n[ "$status" != 255 ] || status=254\nexit "$status"`;
}

/**
 * Runs the script that ssh's stdin carries, which is then at its end for the script. A script of any
 * length fits: Windows starts no program whose command line is over 32,767 characters, which a push's
 * script exceeds once written as `oneLine` writes it.
 */
const fromStdin = 'set -f;IFS=;exec sh -c $(cat)';

/**
 * Runs a script in `sh`, whatever the login shell, from a line that no SSH gateway changes. Some,
 * such as WP Engine's, split a command as a shell would, dropping its quotes and backslashes, and
 * join the words back with spaces. The script travels as `printf` octal escapes, whose backslash
 * `tr` makes from the range `Z-]`.
 */
function oneLine( script: string ): string {
	const format = Array.from( Buffer.from( script ), ( byte ) => {
		const char = String.fromCharCode( byte );
		if ( char === '%' ) {
			return '%%';
		}
		return /[\w.,:/+@=-]/.test( char ) ? char : '${b}' + byte.toString( 8 ).padStart( 3, '0' );
	} ).join( '' );
	return `set -f;b=$(echo C|LC_ALL=C tr A-D Z-]);IFS=;exec sh -c $(printf ${ format })`;
}

const lastLine = ( text: string ) =>
	text
		.trim()
		.split( '\n' )
		.pop()
		?.replace( /^Error:\s*/, '' ) ?? '';

function sshError(
	target: SshHost,
	exitCode: number | null,
	stderr: string,
	stdout = ''
): RemoteSiteError {
	const hostname = target.destination.replace( /^.*@/, '' );
	// How known_hosts names it: a host on another port is `[host]:port`.
	const host = target.port ? `[${ hostname }]:${ target.port }` : hostname;
	const detail = lastLine( stderr );
	if ( exitCode === 255 ) {
		if ( stderr.includes( 'Host key verification failed' ) ) {
			return new RemoteSiteError(
				stderr.includes( 'CHANGED' )
					? sprintf(
							// translators: %s: a server's host name
							__(
								"The SSH host key of %1$s changed. If the server was set up again, remove its old key with `ssh-keygen -R '%1$s'`, then connect the site again."
							),
							host
					  )
					: sprintf(
							// translators: %s: a server's host name
							__(
								'This computer doesn’t know the SSH host key of %s yet. Connect the site again.'
							),
							host
					  ),
				'ssh_host_key'
			);
		}
		if ( stderr.includes( 'Permission denied' ) ) {
			// The server also denies access when ssh had no key to offer.
			const unusableKey = /^(?:Permissions .* are too open\.|Load key .*)$/m.exec( stderr )?.[ 0 ];
			if ( unusableKey ) {
				return new RemoteSiteError(
					sprintf(
						// translators: %s: the reason ssh reported, in English
						__( 'SSH on this computer couldn’t use the private key: %s' ),
						unusableKey
					),
					'ssh_auth'
				);
			}
			if ( target.identity ) {
				return new RemoteSiteError(
					sprintf(
						// translators: %s: an SSH destination, such as deploy@example.com
						__( '%s didn’t accept the SSH key WordPress Studio added to the site. Try again.' ),
						target.destination
					),
					'ssh_auth'
				);
			}
			return new RemoteSiteError(
				sprintf(
					// translators: %s: an SSH destination, such as deploy@example.com
					__(
						'%s didn’t accept your SSH key. Studio connects without prompts: `ssh %s` needs to work in a terminal without asking for a password, with a passphrase-protected key loaded in ssh-agent.'
					),
					target.destination,
					target.destination
				),
				'ssh_auth'
			);
		}
		return new RemoteSiteError(
			detail
				? sprintf(
						// translators: 1: an SSH destination, 2: the error ssh reported
						__( 'Could not connect to %1$s over SSH: %2$s' ),
						target.destination,
						detail
				  )
				: sprintf(
						// translators: %s: an SSH destination
						__( 'The SSH connection to %s closed unexpectedly.' ),
						target.destination
				  ),
			'ssh_connect'
		);
	}
	if ( exitCode === 127 ) {
		return new RemoteSiteError(
			sprintf(
				// translators: %s: an SSH destination
				__(
					'PHP wasn’t found on %s. Install it, or set the command that runs it when you connect the site.'
				),
				target.destination
			),
			'ssh_wp_cli'
		);
	}
	// PHP prints a fatal error to stdout.
	return new RemoteSiteError(
		detail || lastLine( stdout ) || __( 'The command on the server failed.' ),
		'ssh_command'
	);
}

function spawnError( error: NodeJS.ErrnoException ): Error {
	if ( error.code !== 'ENOENT' ) {
		return error;
	}
	return new RemoteSiteError(
		process.platform === 'win32'
			? __(
					'Studio needs the OpenSSH client. Add it in Settings → System → Optional features, then try again.'
			  )
			: __( 'Studio needs the ssh command. Install an OpenSSH client, then try again.' ),
		'ssh_missing'
	);
}

// A command's stdin: what any connection takes, or a Node stream.
type NodeInput = SshInput | Readable;
type RunOptions = ScriptRunOptions< NodeInput >;
export type Ssh = ScriptSsh< NodeInput >;

function nodeStream( input: NodeInput ): Readable {
	if ( ArrayBuffer.isView( input ) ) {
		return Readable.from( [ input ] );
	}
	return 'getReader' in input
		? Readable.fromWeb( input as NodeReadableStream< Uint8Array > )
		: input;
}

function spawnSsh(
	target: SshHost,
	command: string,
	options: RunOptions & ConnectOptions
): Promise< SshResult > {
	return new Promise( ( resolve, reject ) => {
		// A command that reads data from stdin travels as an argument: these are short.
		const script = withExitCode( command );
		const child = spawn(
			sshExecutable(),
			sshArgs( target, options.stdin ? oneLine( script ) : fromStdin, options ),
			{ stdio: [ 'pipe', 'pipe', 'pipe' ], signal: options.signal }
		);
		// The command may exit before it reads everything; its exit code says what happened.
		child.stdin!.on( 'error', () => undefined );
		if ( options.stdin ) {
			nodeStream( options.stdin ).pipe( child.stdin! );
		} else {
			child.stdin!.end( script );
		}
		let stdout = '';
		let stderr = '';
		const output = options.stdout?.getWriter();
		child.stdout!.on( 'data', ( chunk: Buffer ) => {
			if ( ! output ) {
				stdout += chunk;
				return;
			}
			child.stdout!.pause();
			output.write( chunk ).then( () => child.stdout!.resume(), reject );
		} );
		child.stderr!.on( 'data', ( chunk: Buffer ) => ( stderr += chunk ) );
		child.on( 'error', ( error ) => reject( spawnError( error ) ) );
		child.on( 'close', ( exitCode ) => {
			if ( ! output ) {
				resolve( { exitCode, stdout, stderr } );
			} else if ( exitCode !== 0 ) {
				void output.abort().catch( () => undefined );
				resolve( { exitCode, stdout, stderr } );
			} else {
				output.close().then( () => resolve( { exitCode, stdout, stderr } ), reject );
			}
		} );
	} );
}

/**
 * Runs a shell command on the server with the user's own `ssh`, so their keys, agent, config and
 * known hosts apply. Resolves with its output; rejects with a RemoteSiteError that says what to fix.
 */
export async function runSsh(
	target: SshHost,
	command: string,
	options: RunOptions & ConnectOptions = {}
): Promise< string > {
	const { exitCode, stdout, stderr } = await spawnSsh( target, command, options );
	if ( exitCode !== 0 ) {
		throw sshError( target, exitCode, stderr, stdout );
	}
	return stdout;
}

/*
 * Signs in once and leaves a master connection in the background, which the commands of one push,
 * pull or connection share. Windows' OpenSSH can't share a connection, nor can servers whose SSH
 * gateway, such as 20i's, runs one session per connection: there, each command connects.
 */
async function openShared(
	target: SshHost,
	acceptNewHostKey: boolean,
	control = path.join( os.tmpdir(), `studio-ssh-${ randomBytes( 6 ).toString( 'hex' ) }` ),
	persist?: number
): Promise< string | undefined > {
	if ( process.platform === 'win32' ) {
		return undefined;
	}
	await new Promise< void >( ( resolve, reject ) => {
		const child = spawn(
			sshExecutable(),
			sshArgs( target, oneLine( withExitCode( 'true' ) ), {
				acceptNewHostKey,
				control,
				master: true,
				persist,
			} ),
			{ stdio: [ 'ignore', 'ignore', 'pipe' ] }
		);
		let stderr = '';
		child.stderr!.on( 'data', ( chunk: Buffer ) => ( stderr += chunk ) );
		child.on( 'error', ( error ) => reject( spawnError( error ) ) );
		// Once signed in, the first command exits while the master, in the background, still holds
		// its stderr: `close` would wait for the master.
		child.on( 'exit', ( exitCode ) => {
			if ( exitCode === 0 ) {
				child.stderr!.destroy();
				resolve();
			}
		} );
		child.on( 'close', ( exitCode ) => {
			if ( exitCode !== 0 ) {
				reject( sshError( target, exitCode, stderr ) );
			}
		} );
	} );
	// Signing in ran the connection's first session; a gateway refuses the second.
	if ( ( await spawnSsh( target, 'true', { acceptNewHostKey, control } ) ).exitCode !== 0 ) {
		await controlCommand( target, control, 'exit' );
		return undefined;
	}
	return control;
}

function controlCommand(
	{ destination }: SshHost,
	control: string,
	command: 'exit' | 'check'
): Promise< boolean > {
	return new Promise( ( resolve ) => {
		spawn(
			sshExecutable(),
			[ '-O', command, '-o', `ControlPath=${ control }`, '--', destination ],
			{
				stdio: 'ignore',
			}
		)
			.on( 'error', () => resolve( false ) )
			.on( 'close', ( exitCode ) => resolve( exitCode === 0 ) );
	} );
}

// The folder that holds the connections kept between processes: this user's alone, since a
// connection in it runs commands on the server without signing in.
async function keptConnectionsFolder(): Promise< string | undefined > {
	if ( process.platform === 'win32' ) {
		const folder = keptConnectionsFolderPath();
		await mkdir( folder ).catch( () => undefined );
		const isFolder = ( await lstat( folder ).catch( () => undefined ) )?.isDirectory();
		return isFolder && ( await restrictWindowsFolder( folder ) ) ? folder : undefined;
	}
	const { uid } = os.userInfo();
	const folder = keptConnectionsFolderPath();
	await mkdir( folder, { mode: 0o700 } ).catch( () => undefined );
	const stats = await lstat( folder ).catch( () => undefined );
	const own = stats?.isDirectory() && stats.uid === uid && ( stats.mode & 0o077 ) === 0;
	return own ? folder : undefined;
}

function keptConnectionPath( target: SshHost, folder: string ): string {
	// Short: a socket's path can't be much longer than 100 bytes.
	const hash = createHash( 'sha256' )
		.update( JSON.stringify( [ target.destination, target.port ?? null ] ) )
		.digest( 'hex' )
		.slice( 0, 12 );
	return path.join( folder, `${ keptConnectionOwner() }-${ hash }` );
}

// How long a process waits for another to sign in to the same server, and after which a lock
// left by a process that died no longer counts.
const KEPT_LOCK_MS = 60_000;
const KEPT_LOCK_POLL_MS = 200;

/**
 * A connection to the server that outlives the process, so the next process to reach the same
 * server, such as the next turn of a chat or another chat on the site, skips signing in. `reuse`
 * resolves with the one a process left, if it's still open, and `open` signs in for a new one, at
 * `base`. Each owner (`ownKeptSshConnections`) has connections of its own, which close when it
 * exits, or once idle for 10 minutes. While one process signs in, the others reaching the same
 * server for the same owner wait for it and share its connection.
 */
async function openKept< T >(
	target: SshHost,
	onConnecting: ( () => void ) | undefined,
	reuse: ( base: string ) => Promise< T | undefined >,
	open: ( base: string ) => Promise< T >
): Promise< T | undefined > {
	const folder = await keptConnectionsFolder();
	if ( ! folder ) {
		return undefined;
	}
	const base = keptConnectionPath( target, folder );
	const lock = `${ base }.lock`;
	const announce = () => {
		onConnecting?.();
		onConnecting = undefined;
	};
	for (;;) {
		const kept = await reuse( base );
		if ( kept ) {
			return kept;
		}
		if (
			await mkdir( lock ).then(
				() => true,
				() => false
			)
		) {
			break;
		}
		const locked = await lstat( lock ).catch( () => undefined );
		if ( ! locked ) {
			continue;
		}
		if ( Date.now() - locked.mtimeMs > KEPT_LOCK_MS ) {
			await rm( lock, { recursive: true, force: true } );
			continue;
		}
		announce();
		await sleep( KEPT_LOCK_POLL_MS );
	}
	try {
		announce();
		return await open( base );
	} finally {
		await rm( lock, { recursive: true, force: true } );
	}
}

async function startKept( target: SshHost, acceptNewHostKey: boolean, base: string ) {
	const ready = `studio-ready-${ randomBytes( 8 ).toString( 'hex' ) }`;
	const started = await startKeeper( {
		command: sshExecutable(),
		args: sshArgs( target, oneLine( shellServer( ready ) ), { acceptNewHostKey } ),
		ready,
		info: `${ base }.json`,
		idleMs: KEPT_IDLE_SECONDS * 1000,
	} );
	if ( 'spawnError' in started ) {
		throw spawnError( Object.assign( new Error( started.message ), { code: started.spawnError } ) );
	}
	if ( ! ( 'ready' in started ) ) {
		throw sshError( target, started.exitCode, started.stderr );
	}
	const keeper = await connectKeeper( `${ base }.json` );
	if ( ! keeper ) {
		throw sshError( target, 255, '' );
	}
	return keeper;
}

/*
 * A connection that closes once idle for 10 minutes: a master connection (`ControlPersist`), or a
 * keeper where commands can't share one.
 */
function openKeptConnection(
	target: SshHost,
	acceptNewHostKey: boolean,
	onConnecting?: () => void
): Promise< { control: string } | { keeper: Keeper } | undefined > {
	return openKept(
		target,
		onConnecting,
		async ( base ) => {
			if ( existsSync( base ) && ( await controlCommand( target, base, 'check' ) ) ) {
				return { control: base };
			}
			const keeper = await connectKeeper( `${ base }.json` );
			return keeper && { keeper };
		},
		async ( base ) => {
			// A master that ended without removing its socket, which would keep a new one from listening.
			await rm( base, { force: true } );
			const control = await openShared( target, acceptNewHostKey, base, KEPT_IDLE_SECONDS );
			return control ? { control } : { keeper: await startKept( target, acceptNewHostKey, base ) };
		}
	);
}

async function readAll( stream: Readable ): Promise< Buffer > {
	const chunks: Buffer[] = [];
	for await ( const chunk of stream ) {
		chunks.push( Buffer.from( chunk as Buffer | string ) );
	}
	return Buffer.concat( chunks );
}

// Runs commands through a keeper, which signed in for them.
function keptSsh(
	target: SshHost,
	keeper: Keeper,
	acceptNewHostKey: boolean
): Ssh & { close(): Promise< void > } {
	const exec = async ( command: string, options: RunOptions = {} ) => {
		options.signal?.throwIfAborted();
		const input = options.stdin ? await readAll( nodeStream( options.stdin ) ) : Buffer.alloc( 0 );
		const result = await keeper.request( withExitCode( command ), input );
		options.signal?.throwIfAborted();
		if ( result.exitCode === 255 ) {
			throw sshError( target, result.exitCode, result.stderr, result.stdout.toString() );
		}
		if ( ! options.stdout ) {
			return { ...result, stdout: result.stdout.toString() };
		}
		const output = options.stdout.getWriter();
		if ( result.stdout.length ) {
			await output.write( result.stdout );
		}
		if ( result.exitCode === 0 ) {
			await output.close();
		} else {
			await output.abort().catch( () => undefined );
		}
		return { ...result, stdout: '' };
	};
	return {
		run: async ( command, options ) => {
			const { exitCode, stdout, stderr } = await exec( command, options );
			if ( exitCode !== 0 ) {
				throw sshError( target, exitCode, stderr, stdout );
			}
			return stdout;
		},
		exec,
		transfer: ( command, options ) => runSsh( target, command, { ...options, acceptNewHostKey } ),
		close: async () => keeper.close(),
	};
}

/**
 * Signs in to the server once, for commands to share until `close`. With `keep`, `close` leaves the
 * connection open for the next process, and opening reuses one a process left: a master connection,
 * or where commands can't share one, a keeper process (`./keeper`). `onConnecting` runs when
 * opening signs in.
 */
export async function openSsh(
	target: SshHost,
	{
		acceptNewHostKey = false,
		keep = false,
		onConnecting,
	}: { acceptNewHostKey?: boolean; keep?: boolean; onConnecting?: () => void } = {}
): Promise< Ssh & { close(): Promise< void > } > {
	const kept = keep
		? await openKeptConnection( target, acceptNewHostKey, onConnecting )
		: undefined;
	if ( kept && 'keeper' in kept ) {
		return keptSsh( target, kept.keeper, acceptNewHostKey );
	}
	if ( ! kept ) {
		onConnecting?.();
	}
	const control = kept?.control ?? ( await openShared( target, acceptNewHostKey ) );
	return {
		run: ( command, options ) =>
			runSsh( target, command, { ...options, acceptNewHostKey, control } ),
		exec: async ( command, options ) => {
			const result = await spawnSsh( target, command, { ...options, acceptNewHostKey, control } );
			if ( result.exitCode === null || result.exitCode === 255 ) {
				throw sshError( target, result.exitCode, result.stderr, result.stdout );
			}
			return { ...result, exitCode: result.exitCode };
		},
		transfer: ( command, options ) => runSsh( target, command, { ...options, acceptNewHostKey } ),
		close: async () => {
			if ( control && ! kept ) {
				await controlCommand( target, control, 'exit' );
			}
		},
	};
}

// Runs the commands of one push, pull or connection over one connection to the server.
export async function withSsh< T >(
	target: SshHost,
	operation: ( ssh: Ssh ) => Promise< T >,
	options: { acceptNewHostKey?: boolean } = {}
): Promise< T > {
	const ssh = await openSsh( target, options );
	try {
		return await operation( ssh );
	} finally {
		await ssh.close();
	}
}

// Signs in once for the `forwardSsh` calls that follow, again once that closes. Windows' OpenSSH
// can't share a connection.
export async function keepSsh( target: SshHost ): Promise< void > {
	if ( process.platform !== 'win32' ) {
		await ( await openSsh( target, { keep: true } ) ).close();
	}
}

/**
 * A connection to `address` as the server reaches it, over the kept connection if there is one. A
 * keeper only runs commands, so ssh signs in separately there. `failure` resolves once ssh ends,
 * with the reason if it failed.
 */
export async function forwardSsh(
	target: SshHost,
	address: string
): Promise< { stream: Duplex; failure: Promise< Error | undefined > } > {
	const folder = process.platform === 'win32' ? undefined : await keptConnectionsFolder();
	const base = folder && keptConnectionPath( target, folder );
	const control = base && existsSync( base ) ? base : undefined;
	const child = spawn(
		sshExecutable(),
		sshArgs( target, undefined, { control, forward: address } ),
		{
			stdio: [ 'pipe', 'pipe', 'pipe' ],
			windowsHide: true,
		}
	);
	let stderr = '';
	child.stderr.on( 'data', ( chunk: Buffer ) => ( stderr += chunk ) );
	const failure = new Promise< Error | undefined >( ( resolve ) => {
		child.on( 'error', ( error ) => resolve( spawnError( error ) ) );
		child.on( 'close', ( exitCode ) => {
			// Without an exit code, it was stopped here, perhaps just after it said what failed.
			if ( exitCode === 0 || ( exitCode === null && ! stderr ) ) {
				resolve( undefined );
			} else if ( /open failed|forwarding/i.test( stderr ) ) {
				// Signed in, but nothing answers at the address, or the server doesn't allow forwarding.
				resolve(
					new RemoteSiteError(
						sprintf(
							// translators: 1: a site's address, such as localhost:8881. 2: an SSH destination, such as deploy@example.com
							__(
								'Could not reach the site at %1$s on %2$s. Check that the site is running and that the server allows SSH forwarding.'
							),
							address,
							target.destination
						),
						'ssh_forward'
					)
				);
			} else {
				resolve( sshError( target, 255, stderr ) );
			}
		} );
	} );
	// ssh ends as soon as the site closes the connection. Paired directly, its input closing would
	// drop what is still to be read of its output.
	const input = new PassThrough();
	input.pipe( child.stdin ).on( 'error', () => undefined );
	child.stdout.once( 'end', () => input.end() );
	const stream = Duplex.from( { readable: child.stdout, writable: input } );
	stream.on( 'error', () => undefined );
	stream.on( 'close', () => child.kill() );
	return { stream, failure };
}

// Studio's own WP-CLI, which each Studio process names in STUDIO_WP_CLI_PHAR, named by its hash.
let studioWpCli: { file: string; name: Promise< string > } | undefined;
function studioWpCliName( file: string ): Promise< string > {
	if ( studioWpCli?.file !== file ) {
		const name = readFile( file ).then(
			( phar ) =>
				`wp-cli-${ createHash( 'sha256' ).update( phar ).digest( 'hex' ).slice( 0, 12 ) }.phar`
		);
		studioWpCli = { file, name };
	}
	return studioWpCli.name;
}

// Studio's own WP-CLI as `uploadWpCli` takes it, read from the file when a server needs it.
export async function studioWpCliPhar(): Promise< WpCliPhar< Readable > > {
	const file = process.env.STUDIO_WP_CLI_PHAR;
	if ( ! file || ! existsSync( file ) ) {
		throw new RemoteSiteError(
			__( 'WordPress Studio’s copy of WP-CLI is missing. Install WordPress Studio again.' ),
			'ssh_wp_cli'
		);
	}
	return { name: await studioWpCliName( file ), content: async () => createReadStream( file ) };
}

export async function uploadWpCli(
	ssh: Ssh,
	site: Pick< SshConnection, 'destination' | 'path' | 'php' >
): Promise< string > {
	return ( await prepareWpCli( ssh, site, await studioWpCliPhar(), false ) ).name;
}
