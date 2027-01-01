import { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
	openServerShell,
	ServerShellClosed,
	ServerShellGarbled,
	type StartShellSession,
} from '../shell-server';

// An SSH session as this computer's `sh`. Its output closes, and `allEnded` turns true, once the
// server and every process that it started have ended. `detached` gives them a process group of
// their own, which `stop` ends.
const startSh = (
	script: string,
	{ onOutput, onEnd }: Parameters< StartShellSession >[ 1 ],
	detached = false
) => {
	const child = spawn( 'sh', [ '-c', script ], { detached } );
	let closed = false;
	child.stdout.on( 'data', ( chunk: Buffer ) => onOutput( new Uint8Array( chunk ) ) );
	child.on( 'close', () => {
		closed = true;
		onEnd();
	} );
	child.stdin.on( 'error', () => undefined );
	return {
		allEnded: () => closed,
		stop: () => {
			try {
				process.kill( -child.pid!, 'SIGKILL' );
			} catch {
				// All have ended.
			}
		},
		write: ( data: Uint8Array ) => void child.stdin.write( data ),
		close: () => child.stdin.end(),
	};
};

const session: StartShellSession = async ( script, io ) => startSh( script, io );

const text = ( bytes: Uint8Array ) => new TextDecoder().decode( bytes );

describe( 'fragmented shell replies', () => {
	const encode = ( value: string ) => new TextEncoder().encode( value );

	async function openSession() {
		let io!: Parameters< StartShellSession >[ 1 ];
		const shell = await openServerShell( async ( script, sessionIO ) => {
			io = sessionIO;
			const ready = script.match( /^echo (studio-ready-\S+)$/m )![ 1 ];
			io.onOutput( encode( `Welcome\n${ ready }\n` ) );
			return { write: vi.fn(), close: io.onEnd };
		} );
		return { shell, ...io };
	}

	it( 'keeps binary stdout and split UTF-8 stderr with their command across packet boundaries', async () => {
		const { shell, onOutput } = await openSession();
		const first = shell.run( 'true' );
		const second = shell.run( 'cat file' );
		const file = Uint8Array.from( { length: 256 * 1024 + 5 }, ( _, index ) => index % 256 );
		const error = encode( 'café' );
		onOutput( encode( '2 7 ' ) );
		onOutput( encode( `${ file.length } ${ error.length }\n` ) );
		for ( let offset = 0; offset < file.length; offset += 1023 ) {
			const chunk = file.slice( offset, offset + 1023 );
			onOutput( chunk );
			chunk.fill( 0 );
		}
		onOutput( error.subarray( 0, -1 ) );
		onOutput( new Uint8Array( [ error.at( -1 )!, ...encode( '1 0 0 0\n' ) ] ) );

		expect( await first ).toEqual( { exitCode: 0, stdout: new Uint8Array(), stderr: '' } );
		const result = await second;
		expect( result.exitCode ).toBe( 7 );
		expect( Buffer.from( result.stdout ).equals( file ) ).toBe( true );
		expect( result.stderr ).toBe( 'café' );
		shell.close();
	} );

	it( 'rejects incomplete and queued replies when a session ends mid-file', async () => {
		const { shell, onOutput, onEnd } = await openSession();
		const requests = Array.from( { length: 5 }, () => shell.run( 'cat file' ) );
		onOutput( encode( `1 0 ${ Number.MAX_SAFE_INTEGER } 0\n` ) );
		onOutput( new Uint8Array( 32768 ) );
		onEnd();
		for ( const request of requests ) {
			await expect( request ).rejects.toBeInstanceOf( ServerShellClosed );
		}
	} );
} );

describe.skipIf( process.platform === 'win32' )( 'a shell that stays on the server', () => {
	it( 'runs commands at once, each with its own output, errors, exit code and stdin', async () => {
		const shell = await openServerShell( session );
		const bytes = Uint8Array.from( { length: 4096 }, ( _, index ) => index % 256 );

		const results = await Promise.all( [
			...Array.from( { length: 10 }, ( _, index ) =>
				shell.run(
					`sleep 0.1; echo "out ${ index } 100%"; echo err ${ index } >&2; exit ${ index }`
				)
			),
			shell.run( 'cat', { stdin: bytes } ),
		] );
		shell.close();

		expect(
			results.slice( 0, 10 ).map( ( result ) => [ text( result.stdout ), result.stderr ] )
		).toEqual(
			Array.from( { length: 10 }, ( _, index ) => [ `out ${ index } 100%\n`, `err ${ index }\n` ] )
		);
		expect( results.map( ( { exitCode } ) => exitCode ) ).toEqual( [
			0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0,
		] );
		expect( results[ 10 ].stdout ).toEqual( bytes );
	}, 20_000 );

	it( 'stops a command whose signal aborts, and takes the next one', async () => {
		const shell = await openServerShell( session );
		const controller = new AbortController();
		const started = Date.now();
		const stopped = shell.run( 'sleep 30; echo late', { signal: controller.signal } );
		setTimeout( () => controller.abort( new Error( 'Stopped' ) ), 100 );

		await expect( stopped ).rejects.toThrow( 'Stopped' );
		// The server's `sleep` ended too: a command sent after it has its place.
		const all = await Promise.all(
			Array.from( { length: 4 }, () =>
				shell.run( 'echo next' ).then( ( { stdout } ) => text( stdout ) )
			)
		);
		shell.close();

		expect( all ).toEqual( [ 'next\n', 'next\n', 'next\n', 'next\n' ] );
		expect( Date.now() - started ).toBeLessThan( 10_000 );
	} );

	it( 'fails the commands a session that ends was running, and the ones sent after', async () => {
		const shell = await openServerShell( session );
		const running = shell.run( 'sleep 30' );
		shell.close();

		await expect( running ).rejects.toBeInstanceOf( ServerShellClosed );
		await expect( shell.run( 'true' ) ).rejects.toBeInstanceOf( ServerShellClosed );
	} );

	it( 'leaves nothing running once a session has ended and its commands have too', async () => {
		let server!: ReturnType< typeof startSh >;
		const shell = await openServerShell(
			async ( script, io ) => ( server = startSh( script, io, true ) )
		);
		const running = shell.run( 'sleep 0.3' );
		shell.close();
		await expect( running ).rejects.toBeInstanceOf( ServerShellClosed );

		try {
			await vi.waitFor( () => expect( server.allEnded() ).toBe( true ), {
				timeout: 5000,
				interval: 100,
			} );
		} finally {
			server.stop();
		}
	}, 10_000 );

	it( 'closes the session and fails commands when a reply header is garbled', async () => {
		const encoder = new TextEncoder();
		let reply!: ( line: string ) => void;
		const close = vi.fn();
		const write = vi.fn();
		const shell = await openServerShell( async ( script, { onOutput, onEnd } ) => {
			reply = ( line ) => onOutput( encoder.encode( `${ line }\n` ) );
			reply( script.match( /^echo (studio-ready-\S+)$/m )![ 1 ] );
			close.mockImplementation( onEnd );
			return { write, close };
		} );
		const commands = Array.from( { length: 5 }, () => shell.run( 'true' ) );
		const rejected = Promise.all(
			commands.map( ( command ) => expect( command ).rejects.toBeInstanceOf( ServerShellGarbled ) )
		);

		reply( '1 0 garbled 0' );

		await rejected;
		await expect( shell.run( 'true' ) ).rejects.toBeInstanceOf( ServerShellGarbled );
		expect( close ).toHaveBeenCalledOnce();
		expect( write ).toHaveBeenCalledTimes( 4 );
	} );

	it( 'says so when the server can’t start', async () => {
		await expect(
			openServerShell( async ( _script, io ) => {
				setTimeout( io.onEnd, 0 );
				return { write: () => undefined, close: () => undefined };
			} )
		).rejects.toBeInstanceOf( ServerShellClosed );
	} );
} );
