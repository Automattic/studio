import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { withPythonAlias } from '@studio/agent/node/runtime/python-alias';

describe.skipIf( process.platform === 'win32' )( 'withPythonAlias', () => {
	const folders: string[] = [];
	const binWith = async ( ...names: string[] ) => {
		const bin = await mkdtemp( path.join( os.tmpdir(), 'studio-fake-bin-' ) );
		folders.push( bin );
		for ( const name of names ) {
			await writeFile( path.join( bin, name ), `#!/bin/sh\necho ${ name }\n`, { mode: 0o755 } );
		}
		return bin;
	};
	afterEach( async () => {
		await Promise.all(
			folders.splice( 0 ).map( ( folder ) => rm( folder, { recursive: true, force: true } ) )
		);
	} );

	it( 'leaves the PATH alone where python exists', async () => {
		const env = { PATH: await binWith( 'python', 'python3' ) };
		expect( withPythonAlias( env ) ).toBe( env );
	} );

	it( 'leaves the PATH alone where python3 is missing too', async () => {
		const env = { PATH: await binWith() };
		expect( withPythonAlias( env ) ).toBe( env );
	} );

	it( 'adds its folder last, so a python installed later comes first', async () => {
		const bin = await binWith( 'python3' );
		expect( withPythonAlias( { PATH: bin } ).PATH?.split( path.delimiter )[ 0 ] ).toBe( bin );
	} );
} );
