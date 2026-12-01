import fs from 'node:fs/promises';
import os from 'os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { writeHostsFile } from '../hosts-file';
import { sudoExec } from '../sudo-exec';

vi.mock( 'cli/lib/sudo-exec', () => ( { sudoExec: vi.fn() } ) );
let root: string;
afterEach( async () => {
	vi.restoreAllMocks();
	if ( root ) await fs.rm( root, { recursive: true, force: true } );
} );

it.each( [ false, true ] )(
	'uses a private hosts file and cleans it up (sudo failure: %s)',
	async ( fail ) => {
		root = await fs.mkdtemp( path.join( os.tmpdir(), 'hosts staging-' ) );
		vi.spyOn( os, 'tmpdir' ).mockReturnValue( root );
		vi.spyOn( os, 'platform' ).mockReturnValue( 'linux' );
		const planted = path.join( root, 'wp-studio-hosts' );
		await fs.writeFile( planted, 'untouched' );
		let staged = '';
		vi.mocked( sudoExec ).mockImplementationOnce( async ( command ) => {
			expect( await fs.readFile( planted, 'utf8' ) ).toBe( 'untouched' );
			staged = command.match( /(?:< '|type ")([^'"]+)/ )?.[ 1 ] ?? '';
			expect( staged ).not.toBe( planted );
			expect( await fs.readFile( staged, 'utf8' ) ).toBe( '127.0.0.1 site.local' );
			if ( process.platform !== 'win32' ) {
				expect( ( await fs.stat( path.dirname( staged ) ) ).mode & 0o777 ).toBe( 0o700 );
				expect( ( await fs.stat( staged ) ).mode & 0o777 ).toBe( 0o600 );
			}
			if ( fail ) throw new Error( 'sudo denied' );
		} );
		vi.spyOn( console, 'error' ).mockImplementation( () => {} );
		const result = writeHostsFile( '127.0.0.1 site.local' );
		if ( fail ) await expect( result ).rejects.toThrow( 'sudo denied' );
		else await result;
		expect( await fs.readFile( planted, 'utf8' ) ).toBe( 'untouched' );
		await expect( fs.stat( path.dirname( staged ) ) ).rejects.toMatchObject( { code: 'ENOENT' } );
	}
);
