import { spawn, spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
	openServerShell,
	ServerShellClosed,
	ServerShellGarbled,
	type StartShellSession,
} from '../shell-server';

// An SSH session as this computer's `sh`.
const session: StartShellSession = async ( script, { onOutput, onEnd } ) => {
	const child = spawn( 'sh', [ '-c', script ] );
	child.stdout.on( 'data', ( chunk: Buffer ) => onOutput( new Uint8Array( chunk ) ) );
	child.on( 'close', onEnd );
	child.stdin.on( 'error', () => undefined );
	return { write: ( data ) => void child.stdin.write( data ), close: () => child.stdin.end() };
};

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

	it( 'leaves nothing running once a session ends during a command', async () => {
		let ready = '';
		const shell = await openServerShell( ( script, io ) => {
			ready = script.match( /^echo (studio-ready-\S+)$/m )![ 1 ];
			return session( script, io );
		} );
		// Every process of the server has its script, and so `ready`, in its command line.
		const left = () => spawnSync( 'pgrep', [ '-f', ready ], { encoding: 'utf8' } ).stdout.trim();
		const running = shell.run( 'sleep 0.3' );
		shell.close();
		await expect( running ).rejects.toBeInstanceOf( ServerShellClosed );

		try {
			await vi.waitFor( () => expect( left() ).toBe( '' ), { timeout: 5000, interval: 100 } );
		} finally {
			spawnSync( 'pkill', [ '-f', ready ] );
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
