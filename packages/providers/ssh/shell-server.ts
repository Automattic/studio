import type { OnShellProblem, ShellProblemReason } from '../types';

/*
 * A server in `sh` at the other end of one SSH session, which runs the commands sent to it. A
 * command then costs one round trip, where a session of its own costs two and the time the host
 * takes to start it. Nothing here needs Node: a browser's SSH client runs it too.
 */

/**
 * The server. It reads each command as three lines, its id and its script and stdin as `printf`
 * formats, runs the commands at once, and writes each one's id, exit code and the lengths of its
 * output, then the output. A lock file keeps two commands from writing at once, since some hosts,
 * such as WordPress.com, have no FIFO. `$STUDIO_SHELL` holds each running command's process id.
 * It first removes the folders of servers that a host killed, which couldn't remove their own.
 */
export function shellServer( ready: string ): string {
	return `find "\${TMPDIR:-/tmp}" -maxdepth 1 -name 'studio-ssh.*' -mmin +60 -exec rm -rf {} + 2>/dev/null
tmp=$(mktemp -d "\${TMPDIR:-/tmp}/studio-ssh.XXXXXX") || exit 1
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
STUDIO_SHELL=$tmp
export STUDIO_SHELL
echo ${ ready }
while IFS= read -r id && IFS= read -r script && IFS= read -r input; do
	(
		printf "$script" > "$tmp/$id.sh"
		printf "$input" > "$tmp/$id.in"
		sh "$tmp/$id.sh" < "$tmp/$id.in" > "$tmp/$id.out" 2> "$tmp/$id.err" &
		echo $! > "$tmp/$id.pid"
		wait $!
		code=$?
		set -C
		until { :; } 2>/dev/null > "$tmp/lock"; do sleep 0.02 2>/dev/null || sleep 1; done
		printf '%s %s %s %s\\n' "$id" "$code" $(wc -c < "$tmp/$id.out") $(wc -c < "$tmp/$id.err")
		cat "$tmp/$id.out" "$tmp/$id.err"
		rm -f "$tmp/$id.sh" "$tmp/$id.in" "$tmp/$id.out" "$tmp/$id.err" "$tmp/$id.pid" "$tmp/lock"
	) &
done`;
}

// How many commands run at once, the rest waiting their turn: WordPress.com ends a session that
// starts too many processes.
const AT_ONCE = 4;

// What `printf` writes back byte for byte: `%` doubled, and all but plain characters as octal.
function printfFormat( bytes: Uint8Array ): string {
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
}

// The session ended, and the commands it ran with it.
export class ServerShellClosed extends Error {
	constructor() {
		super( 'The connection to the server closed.' );
	}
}

interface ShellResult {
	exitCode: number;
	stdout: Uint8Array;
	stderr: string;
}

export interface ServerShell {
	// Rejects with ServerShellClosed when the session ends first, and with the signal's reason once
	// it aborts, which also stops the command on the server.
	run(
		script: string,
		options?: { stdin?: Uint8Array; signal?: AbortSignal }
	): Promise< ShellResult >;
	close(): void;
}

// The SSH session the server runs in: `start` runs the server's script there, hands its output to
// `onOutput`, and calls `onEnd` when the session ends.
export type StartShellSession = (
	script: string,
	io: { onOutput( chunk: Uint8Array ): void; onEnd(): void }
) => Promise< { write( data: Uint8Array ): void; close(): void } >;

// IDs are allocated in order, including for internal kill commands that have no waiter.
export function isReplyHeader( line: string, lastSentId: number ): boolean {
	if ( ! /^\d+\s+-?\d+\s+\d+\s+\d+$/.test( line ) ) {
		return false;
	}
	const fields = line.split( /\s+/ ).map( Number );
	return fields.every( Number.isSafeInteger ) && fields[ 0 ] > 0 && fields[ 0 ] <= lastSentId;
}

/** Starts the server in a session, and resolves once it takes commands. */
export async function openServerShell(
	start: StartShellSession,
	onProblem?: OnShellProblem
): Promise< ServerShell > {
	const encoder = new TextEncoder();
	const decoder = new TextDecoder();
	const ready = `studio-ready-${ crypto.randomUUID() }`;
	const waiting = new Map<
		number,
		{ id: number; done( result: ShellResult ): void; fail( error: Error ): void }
	>();
	const queue: ( () => void )[] = [];
	let buffer: Uint8Array = new Uint8Array( 0 );
	let frame: { id: number; exitCode: number; out: number; err: number } | undefined;
	let opened: ( () => void ) | undefined;
	let closed = false;
	let closing = false;
	let nextId = 0;
	let reportedGarbledReply = false;

	const report = ( reason: ShellProblemReason ) => {
		try {
			onProblem?.( reason );
		} catch {
			// Diagnostics must not interrupt the parser or prevent commands from settling.
		}
	};
	const onEnd = () => {
		const endedWhileRunning = ! closing && ! closed && waiting.size > 0;
		closed = true;
		opened?.();
		for ( const { fail } of waiting.values() ) {
			fail( new ServerShellClosed() );
		}
		waiting.clear();
		queue.splice( 0 ).forEach( ( send ) => send() );
		if ( endedWhileRunning ) {
			report( 'closed_while_running' );
		}
	};
	const onOutput = ( chunk: Uint8Array ) => {
		const joined = new Uint8Array( buffer.length + chunk.length );
		joined.set( buffer );
		joined.set( chunk, buffer.length );
		buffer = joined;
		for (;;) {
			if ( ! frame ) {
				const end = buffer.indexOf( 10 );
				if ( end < 0 ) {
					return;
				}
				const line = decoder.decode( buffer.subarray( 0, end ) ).trim();
				buffer = buffer.subarray( end + 1 );
				if ( opened ) {
					// What the login shell prints before the server starts.
					if ( line === ready ) {
						opened();
						opened = undefined;
					}
					continue;
				}
				if (
					onProblem &&
					! closing &&
					! closed &&
					! reportedGarbledReply &&
					! isReplyHeader( line, nextId )
				) {
					reportedGarbledReply = true;
					report( 'garbled_reply' );
				}
				const [ id, exitCode, out, err ] = line.split( /\s+/ ).map( Number );
				frame = { id, exitCode, out, err };
			}
			if ( buffer.length < frame.out + frame.err ) {
				return;
			}
			const request = waiting.get( frame.id );
			const result = {
				exitCode: frame.exitCode,
				stdout: buffer.slice( 0, frame.out ),
				stderr: decoder.decode( buffer.subarray( frame.out, frame.out + frame.err ) ),
			};
			buffer = buffer.subarray( frame.out + frame.err );
			frame = undefined;
			if ( request ) {
				waiting.delete( request.id );
				request.done( result );
				queue.shift()?.();
			}
		}
	};

	const starting = new Promise< void >( ( resolve ) => ( opened = resolve ) );
	const session = await start( shellServer( ready ), { onOutput, onEnd } );
	await starting;
	if ( closed ) {
		throw new ServerShellClosed();
	}
	const send = ( id: number, script: string, stdin: Uint8Array = new Uint8Array( 0 ) ) =>
		session.write(
			encoder.encode(
				`${ id }\n${ printfFormat( encoder.encode( script ) ) }\n${ printfFormat( stdin ) }\n`
			)
		);

	return {
		run: ( script, { stdin, signal } = {} ) =>
			new Promise( ( resolve, reject ) => {
				let id: number | undefined;
				const onAbort = () => {
					reject( signal!.reason );
					if ( id !== undefined && waiting.has( id ) ) {
						// Its place stays taken until the server says it ended.
						waiting.set( id, { id, done: () => undefined, fail: () => undefined } );
						send(
							++nextId,
							`pid=$(cat "$STUDIO_SHELL/${ id }.pid") && { pkill -P "$pid"; kill "$pid"; }`
						);
					}
				};
				const settle = () => signal?.removeEventListener( 'abort', onAbort );
				const begin = () => {
					if ( closed ) {
						reject( new ServerShellClosed() );
					} else if ( signal?.aborted ) {
						queue.shift()?.();
					} else {
						id = ++nextId;
						waiting.set( id, {
							id,
							done: ( result ) => ( settle(), resolve( result ) ),
							fail: ( error ) => ( settle(), reject( error ) ),
						} );
						send( id, script, stdin );
					}
				};
				if ( signal?.aborted ) {
					reject( signal.reason );
					return;
				}
				signal?.addEventListener( 'abort', onAbort, { once: true } );
				if ( waiting.size < AT_ONCE ) {
					begin();
				} else {
					queue.push( begin );
				}
			} ),
		close: () => {
			closing = true;
			session.close();
			onEnd();
		},
	};
}
