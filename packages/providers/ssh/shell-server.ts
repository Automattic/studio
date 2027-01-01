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
 * A command that outlives the server finds its folder gone, and ends without a reply.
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
		until { :; } 2>/dev/null > "$tmp/lock"; do
			[ -d "$tmp" ] || exit
			sleep 0.02 2>/dev/null || sleep 1
		done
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

export class ServerShellGarbled extends Error {
	constructor() {
		super( "The server's reply couldn't be read." );
	}
}

interface ShellResult {
	exitCode: number;
	stdout: Uint8Array;
	stderr: string;
}

export interface ServerShell {
	// Rejects with ServerShellClosed when the session ends, ServerShellGarbled when a reply can't
	// be read, or the signal's reason when it aborts, which also stops the command on the server.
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

/** Starts the server in a session, and resolves once it takes commands. */
export async function openServerShell( start: StartShellSession ): Promise< ServerShell > {
	const encoder = new TextEncoder();
	const decoder = new TextDecoder();
	const ready = `studio-ready-${ crypto.randomUUID() }`;
	const waiting = new Map<
		number,
		{ id: number; done( result: ShellResult ): void; fail( error: Error ): void }
	>();
	const queue: ( () => void )[] = [];
	let buffer: Uint8Array = new Uint8Array( 0 );
	let received = 0;
	let frame: { id: number; exitCode: number; out: number; err: number } | undefined;
	let opened: ( () => void ) | undefined;
	let failure: Error | undefined;
	// Output can arrive before start returns the session handle.
	let closeWhenStarted = false;
	let closeSession = () => {
		closeWhenStarted = true;
	};
	let nextId = 0;

	const consume = ( length: number ) => {
		received -= length;
		buffer = received ? buffer.subarray( length ) : new Uint8Array( 0 );
	};
	const failShell = ( error: Error ) => {
		if ( failure ) {
			return;
		}
		failure = error;
		consume( received );
		opened?.();
		for ( const { fail } of waiting.values() ) {
			fail( error );
		}
		waiting.clear();
		queue.splice( 0 ).forEach( ( send ) => send() );
	};
	const onEnd = () => failShell( new ServerShellClosed() );
	const onOutput = ( chunk: Uint8Array ) => {
		if ( failure ) {
			return;
		}
		const size = received + chunk.length;
		if ( size > buffer.length ) {
			// Grow with the bytes received. A reply header alone must never reserve its stated size.
			const capacity = frame ? Math.min( received * 2, frame.out + frame.err ) : received * 2;
			const grown = new Uint8Array( Math.max( size, capacity ) );
			grown.set( buffer.subarray( 0, received ) );
			buffer = grown;
		}
		buffer.set( chunk, received );
		received = size;
		for (;;) {
			if ( ! frame ) {
				const end = buffer.subarray( 0, received ).indexOf( 10 );
				if ( end < 0 ) {
					return;
				}
				const line = decoder.decode( buffer.subarray( 0, end ) ).trim();
				consume( end + 1 );
				if ( opened ) {
					// What the login shell prints before the server starts.
					if ( line === ready ) {
						opened();
						opened = undefined;
					}
					continue;
				}
				const fields = line.split( ' ' ).map( Number );
				const [ id, exitCode, out, err ] = fields;
				// IDs are sent in order, including the kill commands that have no waiter.
				if (
					! /^\d+ -?\d+ \d+ \d+$/.test( line ) ||
					! fields.every( Number.isSafeInteger ) ||
					id < 1 ||
					id > nextId
				) {
					failShell( new ServerShellGarbled() );
					closeSession();
					return;
				}
				frame = { id, exitCode, out, err };
			}
			if ( received < frame.out + frame.err ) {
				return;
			}
			const request = waiting.get( frame.id );
			const result = {
				exitCode: frame.exitCode,
				stdout: buffer.slice( 0, frame.out ),
				stderr: decoder.decode( buffer.subarray( frame.out, frame.out + frame.err ) ),
			};
			consume( frame.out + frame.err );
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
	closeSession = () => session.close();
	if ( closeWhenStarted ) {
		closeSession();
	}
	await starting;
	if ( failure ) {
		throw failure;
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
					if ( failure ) {
						settle();
						reject( failure );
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
			session.close();
			onEnd();
		},
	};
}
