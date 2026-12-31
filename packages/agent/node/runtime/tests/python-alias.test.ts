import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aliasPythonInShell } from '@studio/agent/node/runtime/python-alias';

describe.skipIf( process.platform === 'win32' )( 'aliasPythonInShell', () => {
	const folders: string[] = [];
	// Runs `python make-page.py` as the Bash tool would, on a computer with only these programs.
	const runPython = async ( ...programs: string[] ) => {
		const bin = await mkdtemp( path.join( os.tmpdir(), 'studio-fake-bin-' ) );
		folders.push( bin );
		for ( const name of programs ) {
			await writeFile( path.join( bin, name ), `#!/bin/sh\necho "${ name } got $*"\n`, {
				mode: 0o755,
			} );
		}
		const env = { PATH: bin };
		const { command } = aliasPythonInShell( { command: 'python make-page.py', cwd: bin, env } );
		return spawnSync( '/bin/sh', [ '-c', command ], { env, encoding: 'utf8' } );
	};
	afterEach( async () => {
		await Promise.all(
			folders.splice( 0 ).map( ( folder ) => rm( folder, { recursive: true, force: true } ) )
		);
	} );

	it( 'runs python3 where the computer has no python', async () => {
		expect( ( await runPython( 'python3' ) ).stdout ).toBe( 'python3 got make-page.py\n' );
	} );

	it( 'runs the python the computer has', async () => {
		expect( ( await runPython( 'python', 'python3' ) ).stdout ).toBe( 'python got make-page.py\n' );
	} );

	it( 'reports python as missing where python3 is missing too', async () => {
		const { status, stderr } = await runPython();
		expect( status ).toBe( 127 );
		expect( stderr ).toMatch( /python: (command )?not found/ );
	} );
} );
