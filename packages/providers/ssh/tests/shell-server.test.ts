import { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { openServerShell, ServerShellClosed, type StartShellSession } from '../shell-server';

// An SSH session as this computer's `sh`.
const session: StartShellSession = async ( script, { onOutput, onEnd } ) => {
	const child = spawn( 'sh', [ '-c', script ] );
	child.stdout.on( 'data', ( chunk: Buffer ) => onOutput( new Uint8Array( chunk ) ) );
	child.on( 'close', onEnd );
	child.stdin.on( 'error', () => undefined );
	return { write: ( data ) => void child.stdin.write( data ), close: () => child.stdin.end() };
};

const text = ( bytes: Uint8Array ) => new TextDecoder().decode( bytes );

describe( 'shell problem reporting', () => {
	it.each( [
		{ name: 'malformed headers', headers: 'invalid\nstill invalid\n', reason: 'garbled_reply' },
		{ name: 'unsent ids', headers: '2 0 0 0\n3 0 0 0\n', reason: 'garbled_reply' },
		{ name: 'unexpected end', headers: '', reason: 'closed_while_running' },
		{ name: 'explicit close', headers: '', reason: undefined },
	] )( 'reports only the expected reason for $name', async ( { headers, reason } ) => {
		const onProblem = vi.fn();
		const encoder = new TextEncoder();
		let io!: Parameters< StartShellSession >[ 1 ];
		const shell = await openServerShell( async ( script, handlers ) => {
			io = handlers;
			const ready = /^echo (studio-ready-.*)$/m.exec( script )![ 1 ];
			io.onOutput( encoder.encode( `login banner\n${ ready }\n` ) );
			return { write: () => undefined, close: io.onEnd };
		}, onProblem );
		const running = shell.run( 'true' );

		if ( headers ) {
			io.onOutput( encoder.encode( headers ) );
			shell.close();
		} else if ( reason ) {
			io.onEnd();
			io.onEnd();
		} else {
			shell.close();
		}

		await expect( running ).rejects.toBeInstanceOf( ServerShellClosed );
		expect( onProblem.mock.calls ).toEqual( reason ? [ [ reason ] ] : [] );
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
		const onProblem = vi.fn();
		const shell = await openServerShell( session, onProblem );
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
		expect( onProblem ).not.toHaveBeenCalled();
		expect( Date.now() - started ).toBeLessThan( 10_000 );
	} );

	it( 'fails the commands a session that ends was running, and the ones sent after', async () => {
		const shell = await openServerShell( session );
		const running = shell.run( 'sleep 30' );
		shell.close();

		await expect( running ).rejects.toBeInstanceOf( ServerShellClosed );
		await expect( shell.run( 'true' ) ).rejects.toBeInstanceOf( ServerShellClosed );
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
