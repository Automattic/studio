import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { openLiveSite, type LiveShell } from '../live-site';

// A connection as an app provides it: it runs commands, here in this computer's `sh`, reads bytes,
// and has no `transfer`.
function localShell( home: string ): LiveShell[ 'ssh' ] {
	const exec: LiveShell[ 'ssh' ][ 'exec' ] = ( command, { stdin, stdout } = {} ) =>
		new Promise( ( resolve, reject ) => {
			const child = spawn( 'sh', [ '-c', command ], { env: { ...process.env, HOME: home } } );
			const chunks: Buffer[] = [];
			let stderr = '';
			child.stdout.on( 'data', ( chunk: Buffer ) => chunks.push( chunk ) );
			child.stderr.on( 'data', ( chunk: Buffer ) => ( stderr += chunk ) );
			child.on( 'error', reject );
			child.on( 'close', async ( exitCode ) => {
				const output = Buffer.concat( chunks );
				const writer = stdout?.getWriter();
				await writer?.write( new Uint8Array( output ) );
				await writer?.close();
				resolve( { exitCode: exitCode ?? 1, stdout: stdout ? '' : output.toString(), stderr } );
			} );
			child.stdin.end( ArrayBuffer.isView( stdin ) ? stdin : undefined );
		} );
	return {
		exec,
		run: async ( command, options ) => {
			const result = await exec( command, options );
			if ( result.exitCode !== 0 ) {
				throw new Error( result.stderr );
			}
			return result.stdout;
		},
		close: vi.fn( async () => undefined ),
	};
}

it.skipIf( process.platform === 'win32' )(
	'opens a site over a connection that only runs commands, and reads its files as bytes',
	async () => {
		const home = mkdtempSync( path.join( os.tmpdir(), 'studio-live-site-' ) );
		const root = path.join( home, 'www' );
		mkdirSync( root );
		const ssh = localShell( home );
		try {
			const live = await openLiveSite(
				{ destination: 'acme.test', path: root, php: 'sh', contentDir: `${ root }/wp-content` },
				'https://acme.test',
				{
					ssh,
					wpCli: {
						name: 'wp-cli-0123456789ab.phar',
						content: async () => new TextEncoder().encode( 'phar' ),
					},
				}
			);
			expect(
				readFileSync( path.join( home, '.studio-sync/wp-cli-0123456789ab.phar' ), 'utf8' )
			).toBe( 'phar' );

			const file = path.join( root, 'wp-content/themes/acme/style.css' );
			await live.files.write( file, '/* é */' );
			const bytes = await live.files.read( file );
			expect( Buffer.isBuffer( bytes ) ).toBe( false );
			expect( new TextDecoder().decode( bytes ) ).toBe( '/* é */' );
			expect(
				await live.files.glob( '**/*.css', root, { ignore: [ '**/plugins/**' ], limit: 10 } )
			).toEqual( [ 'wp-content/themes/acme/style.css' ] );

			await expect( live.files.read( `${ file }.bak` ) ).rejects.toMatchObject( {
				code: 'ENOENT',
			} );

			await live.close();
			expect( ssh.close ).toHaveBeenCalledOnce();
		} finally {
			rmSync( home, { recursive: true, force: true } );
		}
	}
);
