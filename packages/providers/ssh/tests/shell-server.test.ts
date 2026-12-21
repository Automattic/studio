import { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
	openServerShell,
	ServerShellClosed,
	ServerShellGarbled,
	type StartShellSession,
} from '../shell-server';

// An SSH session as this computer's `sh`. `detached` gives the server a process group of its own,
// with its process id, which holds all that it starts.
const startSh = (
	script: string,
	{ onOutput, onEnd }: Parameters< StartShellSession >[ 1 ],
	detached = false
) => {
	const child = spawn( 'sh', [ '-c', script ], { detached } );
	child.stdout.on( 'data', ( chunk: Buffer ) => onOutput( new Uint8Array( chunk ) ) );
	child.on( 'close', onEnd );
	child.stdin.on( 'error', () => undefined );
	return {
		pid: child.pid!,
		write: ( data: Uint8Array ) => void child.stdin.write( data ),
		close: () => child.stdin.end(),
	};
};

const session: StartShellSession = async ( script, io ) => startSh( script, io );

const text = ( bytes: Uint8Array ) => new TextDecoder().decode( bytes );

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
		let group = 0;
		const shell = await openServerShell( async ( script, io ) => {
			const started = startSh( script, io, true );
			group = started.pid;
			return started;
		} );
		const signalGroup = ( signal: NodeJS.Signals | 0 ) => {
			try {
				return process.kill( -group, signal );
			} catch {
				return false;
			}
		};
		const running = shell.run( 'sleep 0.3' );
		shell.close();
		await expect( running ).rejects.toBeInstanceOf( ServerShellClosed );

		try {
			await vi.waitFor( () => expect( signalGroup( 0 ) ).toBe( false ), {
				timeout: 5000,
				interval: 100,
			} );
		} finally {
			signalGroup( 'SIGKILL' );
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
