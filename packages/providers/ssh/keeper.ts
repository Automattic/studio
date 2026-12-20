import { spawn, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import { isReplyHeader } from './shell-server';
import type { OnShellProblem, ShellProblemReason } from '../types';

/*
 * Windows' OpenSSH can't keep a master connection for other processes to share. There, a keeper
 * process holds one `ssh` session open in the background, running `shellServer` on the other end,
 * and runs the commands that each process sends it over a local pipe. It closes once idle.
 */

export interface KeeperOptions {
	// The `ssh` to run and its arguments, whose remote command is `shellServer( ready )`.
	command: string;
	args: string[];
	ready: string;
	// Where the keeper writes the pipe it listens on, and the token a process must send first.
	info: string;
	idleMs: number;
}

export type KeeperStart =
	| { ready: true }
	| { exitCode: number | null; stderr: string }
	| { spawnError: string; message: string };

interface KeptResult {
	exitCode: number;
	stdout: Buffer;
	stderr: string;
}

export interface Keeper {
	request( script: string, input: Buffer ): Promise< KeptResult >;
	close(): void;
}

/*
 * The keeper itself, which runs in a process of its own from its source: it uses nothing from
 * outside its body, and loads Node's modules with the `require` it's given, which a bundler leaves
 * alone.
 */
function keeperMain(
	options: KeeperOptions,
	load: NodeJS.Require,
	validHeader: typeof isReplyHeader
): void {
	const { spawn: start } = load( 'node:child_process' ) as typeof import('node:child_process');
	const { randomBytes, timingSafeEqual } = load( 'node:crypto' ) as typeof import('node:crypto');
	const fs = load( 'node:fs' ) as typeof import('node:fs');
	const os = load( 'node:os' ) as typeof import('node:os');
	const nodePath = load( 'node:path' ) as typeof import('node:path');
	const { createServer } = load( 'node:net' ) as typeof import('node:net');

	const token = randomBytes( 24 ).toString( 'hex' );
	const name = `studio-ssh-${ randomBytes( 8 ).toString( 'hex' ) }`;
	const endpoint =
		process.platform === 'win32'
			? `\\\\.\\pipe\\${ name }`
			: nodePath.join( os.tmpdir(), `${ name }.sock` );
	let reported = false;
	const report = ( message: KeeperStart ) => {
		if ( ! reported ) {
			reported = true;
			process.stdout.write( `${ JSON.stringify( message ) }\n` );
		}
	};

	// What `printf` writes back byte for byte: `%` doubled, and all but plain characters as octal.
	const format = ( bytes: Buffer ) => {
		let text = '';
		for ( const byte of bytes ) {
			const char = String.fromCharCode( byte );
			text +=
				char === '%'
					? '%%'
					: /[\w.,:/+@=-]/.test( char )
					? char
					: `\\${ byte.toString( 8 ).padStart( 3, '0' ) }`;
		}
		return text;
	};

	type Client = import('node:net').Socket;
	const clients = new Set< Client >();
	const pending = new Map< number, { client: Client; id: number; reportProblems?: true } >();
	let nextId = 0;
	let ready = false;
	let closing = false;
	let timer: ReturnType< typeof setTimeout > | undefined;
	const server = createServer();

	const ssh = start( options.command, options.args, {
		stdio: [ 'pipe', 'pipe', 'pipe' ],
		windowsHide: true,
	} );
	let sshError = '';
	ssh.stdin!.on( 'error', () => undefined );
	ssh.stderr!.on( 'data', ( chunk: Buffer ) => {
		sshError = ( sshError + chunk ).slice( -65536 );
	} );

	const send = ( client: Client, message: object ) => {
		if ( ! client.destroyed ) {
			client.write( `${ JSON.stringify( message ) }\n` );
		}
	};

	let reportedGarbledReply = false;
	const reportProblem = ( problem: ShellProblemReason ): boolean => {
		for ( const { client, reportProblems } of pending.values() ) {
			if ( reportProblems && ! client.destroyed && ! client.writableEnded ) {
				// One client reports for the shell even when multiple processes share it.
				send( client, { problem } );
				return true;
			}
		}
		return false;
	};

	const idle = () => {
		clearTimeout( timer );
		if ( ready && ! closing && clients.size === 0 && pending.size === 0 ) {
			timer = setTimeout( shutdown, options.idleMs );
		}
	};

	function shutdown() {
		if ( closing ) {
			return;
		}
		closing = true;
		clearTimeout( timer );
		try {
			if ( JSON.parse( fs.readFileSync( options.info, 'utf8' ) ).token === token ) {
				fs.rmSync( options.info, { force: true } );
			}
		} catch {
			// Another keeper replaced it, or it's gone.
		}
		for ( const { client, id } of pending.values() ) {
			send( client, { id, exitCode: 255, stdout: '', stderr: sshError } );
		}
		pending.clear();
		for ( const client of clients ) {
			client.end();
		}
		ssh.stdin!.end();
		ssh.kill();
		server.close( () => process.exit( 0 ) );
		setTimeout( () => process.exit( 0 ), 1000 ).unref();
	}

	let buffer = Buffer.alloc( 0 );
	let frame: { id: number; status: number; out: number; err: number } | undefined;
	ssh.stdout!.on( 'data', ( chunk: Buffer ) => {
		buffer = Buffer.concat( [ buffer, chunk ] );
		for (;;) {
			if ( ! frame ) {
				const end = buffer.indexOf( 10 );
				if ( end < 0 ) {
					return;
				}
				const line = buffer.subarray( 0, end ).toString().trim();
				buffer = buffer.subarray( end + 1 );
				if ( ! ready ) {
					// What the login shell prints before the server starts.
					if ( line === options.ready ) {
						ready = true;
						listen();
					}
					continue;
				}
				if ( ! closing && ! reportedGarbledReply && ! validHeader( line, nextId ) ) {
					reportedGarbledReply = reportProblem( 'garbled_reply' );
				}
				const [ id, status, out, err ] = line.split( /\s+/ ).map( Number );
				frame = { id, status, out, err };
			}
			if ( buffer.length < frame.out + frame.err ) {
				return;
			}
			const stdout = buffer.subarray( 0, frame.out );
			const stderr = buffer.subarray( frame.out, frame.out + frame.err );
			buffer = buffer.subarray( frame.out + frame.err );
			const request = pending.get( frame.id );
			pending.delete( frame.id );
			if ( request ) {
				send( request.client, {
					id: request.id,
					exitCode: frame.status,
					stdout: stdout.toString( 'base64' ),
					stderr: stderr.toString(),
				} );
			}
			frame = undefined;
			idle();
		}
	} );

	ssh.on( 'error', ( error: NodeJS.ErrnoException ) => {
		report( { spawnError: error.code ?? '', message: error.message } );
		shutdown();
	} );
	ssh.on( 'close', ( exitCode ) => {
		report( { exitCode, stderr: sshError } );
		if ( ! closing ) {
			reportProblem( 'closed_while_running' );
		}
		shutdown();
	} );

	server.on( 'connection', ( client ) => {
		clients.add( client );
		idle();
		let authorized = false;
		let input = '';
		client.setEncoding( 'utf8' );
		client.on( 'error', () => undefined );
		client.on( 'close', () => {
			clients.delete( client );
			idle();
		} );
		client.on( 'data', ( chunk: string ) => {
			input += chunk;
			for ( let end = input.indexOf( '\n' ); end >= 0; end = input.indexOf( '\n' ) ) {
				const line = input.slice( 0, end );
				input = input.slice( end + 1 );
				if ( ! authorized ) {
					const given = Buffer.from( line );
					const expected = Buffer.from( token );
					if ( given.length !== expected.length || ! timingSafeEqual( given, expected ) ) {
						client.destroy();
						return;
					}
					authorized = true;
					send( client, { ok: true } );
					continue;
				}
				const {
					id,
					script,
					input: data,
					close,
					reportProblems,
				} = JSON.parse( line ) as {
					id: number;
					script: string;
					input: string;
					close?: true;
					reportProblems?: true;
				};
				if ( close ) {
					shutdown();
					return;
				}
				if ( closing ) {
					send( client, { id, exitCode: 255, stdout: '', stderr: sshError } );
					continue;
				}
				nextId += 1;
				pending.set( nextId, { client, id, reportProblems } );
				ssh.stdin!.write(
					`${ nextId }\n${ format( Buffer.from( script ) ) }\n${ format(
						Buffer.from( data, 'base64' )
					) }\n`
				);
			}
		} );
	} );

	function listen() {
		server.listen( endpoint, () => {
			const temporary = `${ options.info }.${ process.pid }`;
			fs.writeFileSync( temporary, JSON.stringify( { endpoint, token, pid: process.pid } ), {
				mode: 0o600,
			} );
			fs.renameSync( temporary, options.info );
			report( { ready: true } );
			idle();
		} );
	}
}

/**
 * Starts a keeper in a process of its own, which outlives this one, and resolves once it has signed
 * in and listens, or with how signing in failed.
 */
export function startKeeper( options: KeeperOptions ): Promise< KeeperStart > {
	return new Promise( ( resolve, reject ) => {
		const child = spawn(
			process.execPath,
			[
				'-e',
				`(${ keeperMain.toString() })(${ JSON.stringify(
					options
				) }, require, ${ isReplyHeader.toString() })`,
			],
			{
				detached: true,
				stdio: [ 'ignore', 'pipe', 'ignore' ],
				windowsHide: true,
				// Electron, when the owner is WordPress Studio, runs it as Node.
				env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
			}
		);
		let output = '';
		child.on( 'error', reject );
		child.stdout!.setEncoding( 'utf8' );
		child.stdout!.on( 'data', ( chunk: string ) => {
			output += chunk;
			const end = output.indexOf( '\n' );
			if ( end >= 0 ) {
				child.stdout!.destroy();
				child.unref();
				resolve( JSON.parse( output.slice( 0, end ) ) as KeeperStart );
			}
		} );
		child.on( 'close', ( exitCode ) =>
			reject( new Error( `The SSH keeper exited with ${ exitCode } before it was ready.` ) )
		);
	} );
}

/** Connects to the keeper that `info` names, if it still runs. */
export async function connectKeeper(
	info: string,
	onProblem?: OnShellProblem
): Promise< Keeper | undefined > {
	let endpoint: string;
	let token: string;
	try {
		( { endpoint, token } = JSON.parse( await readFile( info, 'utf8' ) ) as {
			endpoint: string;
			token: string;
		} );
	} catch {
		return undefined;
	}
	const socket = net.connect( endpoint );
	socket.setEncoding( 'utf8' );
	const waiting = new Map< number, ( result: KeptResult ) => void >();
	let nextId = 0;
	let closed = false;
	const opened = await new Promise< boolean >( ( resolve ) => {
		let input = '';
		socket.on( 'error', () => resolve( false ) );
		socket.on( 'close', () => {
			closed = true;
			resolve( false );
			for ( const done of waiting.values() ) {
				done( { exitCode: 255, stdout: Buffer.alloc( 0 ), stderr: '' } );
			}
			waiting.clear();
		} );
		socket.on( 'connect', () => socket.write( `${ token }\n` ) );
		socket.on( 'data', ( chunk: string ) => {
			input += chunk;
			for ( let end = input.indexOf( '\n' ); end >= 0; end = input.indexOf( '\n' ) ) {
				const message = JSON.parse( input.slice( 0, end ) ) as {
					ok?: true;
					problem?: unknown;
					id: number;
					exitCode: number;
					stdout: string;
					stderr: string;
				};
				input = input.slice( end + 1 );
				if ( message.ok ) {
					resolve( true );
					continue;
				}
				if ( message.problem === 'garbled_reply' || message.problem === 'closed_while_running' ) {
					try {
						onProblem?.( message.problem );
					} catch {
						// Diagnostics must not interfere with command replies.
					}
					continue;
				}
				const done = waiting.get( message.id );
				waiting.delete( message.id );
				done?.( {
					exitCode: message.exitCode,
					stdout: Buffer.from( message.stdout, 'base64' ),
					stderr: message.stderr,
				} );
			}
		} );
	} );
	if ( ! opened ) {
		socket.destroy();
		return undefined;
	}
	return {
		request: ( script, input ) =>
			new Promise( ( resolve ) => {
				if ( closed ) {
					resolve( { exitCode: 255, stdout: Buffer.alloc( 0 ), stderr: '' } );
					return;
				}
				nextId += 1;
				waiting.set( nextId, resolve );
				socket.write(
					`${ JSON.stringify( {
						id: nextId,
						script,
						input: input.toString( 'base64' ),
						reportProblems: onProblem ? true : undefined,
					} ) }\n`
				);
			} ),
		close: () => socket.end(),
	};
}

// Asks each keeper that `infos` names to close, from a process of its own, which uses nothing from
// outside its body. A keeper that no longer runs leaves a file behind, which it removes.
function closeKeepers( infos: string[], load: NodeJS.Require ): void {
	const fs = load( 'node:fs' ) as typeof import('node:fs');
	const { connect } = load( 'node:net' ) as typeof import('node:net');
	let left = infos.length;
	setTimeout( () => process.exit( 0 ), 4000 ).unref();
	for ( const info of infos ) {
		let closed = false;
		const done = () => {
			if ( ! closed ) {
				closed = true;
				left -= 1;
			}
			if ( left === 0 ) {
				process.exit( 0 );
			}
		};
		let endpoint: string;
		let token: string;
		try {
			( { endpoint, token } = JSON.parse( fs.readFileSync( info, 'utf8' ) ) as {
				endpoint: string;
				token: string;
			} );
		} catch {
			done();
			continue;
		}
		const socket = connect( endpoint );
		socket.on( 'connect', () => socket.write( `${ token }\n{"close":true}\n` ) );
		socket.on( 'error', () => {
			fs.rmSync( info, { force: true } );
			done();
		} );
		socket.on( 'close', done );
	}
}

/** Closes the keepers that `infos` names, and waits for them to close. Synchronous, for `exit`. */
export function closeKeepersSync( infos: string[] ): void {
	if ( infos.length === 0 ) {
		return;
	}
	spawnSync(
		process.execPath,
		[ '-e', `(${ closeKeepers.toString() })(${ JSON.stringify( infos ) }, require)` ],
		{
			stdio: 'ignore',
			timeout: 5_000,
			windowsHide: true,
			env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
		}
	);
}
