import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { __, sprintf } from '@wordpress/i18n';
import { RemoteSiteError } from '../errors';
import {
	uploadWpCli as uploadPhar,
	type RunOptions as ScriptRunOptions,
	type Ssh as ScriptSsh,
	type SshConnection,
	type SshInput,
	type SshResult,
	type WpCliPhar,
} from './script';
import type { SshTarget } from './address';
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

// Windows ships the OpenSSH client, which an app's PATH doesn't always include.
export function sshExecutable(): string {
	const bundled =
		process.platform === 'win32' && process.env.SystemRoot
			? path.join( process.env.SystemRoot, 'System32', 'OpenSSH', 'ssh.exe' )
			: undefined;
	return bundled && existsSync( bundled ) ? bundled : 'ssh';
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
	remoteCommand: string,
	{
		acceptNewHostKey = false,
		compress = false,
		control,
		master = false,
	}: ConnectOptions & { compress?: boolean }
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
		...( identity
			? [
					`IdentityFile="${ identity.key }"`,
					'IdentitiesOnly=yes',
					`UserKnownHostsFile="${ identity.knownHosts }"`,
			  ]
			: [] ),
		...( control
			? [ `ControlPath=${ control }`, `ControlMaster=${ master ? 'yes' : 'no' }` ]
			: [] ),
		// A master left behind, by a crash, closes once it has been idle for 5 minutes.
		...( master ? [ 'ControlPersist=300' ] : [] ),
	];
	return [
		'-T',
		...( compress ? [ '-C' ] : [] ),
		...options.flatMap( ( option ) => [ '-o', option ] ),
		...( port ? [ '-p', String( port ) ] : [] ),
		'--',
		destination,
		remoteCommand,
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
 * pull or connection share. Windows' OpenSSH can't share a connection: there, each command connects.
 */
async function openShared(
	target: SshHost,
	acceptNewHostKey: boolean
): Promise< string | undefined > {
	if ( process.platform === 'win32' ) {
		return undefined;
	}
	const control = path.join( os.tmpdir(), `studio-ssh-${ randomBytes( 6 ).toString( 'hex' ) }` );
	await new Promise< void >( ( resolve, reject ) => {
		const child = spawn(
			sshExecutable(),
			sshArgs( target, oneLine( withExitCode( 'true' ) ), {
				acceptNewHostKey,
				control,
				master: true,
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
	return control;
}

function closeShared( { destination }: SshHost, control: string ): Promise< void > {
	return new Promise( ( resolve ) => {
		spawn( sshExecutable(), [ '-O', 'exit', '-o', `ControlPath=${ control }`, '--', destination ], {
			stdio: 'ignore',
		} )
			.on( 'error', () => resolve() )
			.on( 'close', () => resolve() );
	} );
}

// Signs in to the server once, for commands to share until `close`.
export async function openSsh(
	target: SshHost,
	{ acceptNewHostKey = false }: { acceptNewHostKey?: boolean } = {}
): Promise< Ssh & { close(): Promise< void > } > {
	const control = await openShared( target, acceptNewHostKey );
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
			if ( control ) {
				await closeShared( target, control );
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
	return uploadPhar( ssh, site, await studioWpCliPhar() );
}
