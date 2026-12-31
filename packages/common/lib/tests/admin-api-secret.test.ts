import { existsSync, readFileSync } from 'fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'fs/promises';
import path from 'path';
import { setImmediate } from 'timers/promises';
import { getAdminApiSecret } from '@studio/common/lib/admin-api-secret';
import { getAdminApiSecretPath } from '@studio/common/lib/well-known-paths';

describe( 'getAdminApiSecret', () => {
	beforeEach( async () => {
		await rm( getAdminApiSecretPath(), { force: true } );
	} );

	it( 'creates a random secret that only the user can read', async () => {
		const secret = await getAdminApiSecret();

		expect( secret ).toMatch( /^[0-9a-f]{64}$/ );
		expect( await readFile( getAdminApiSecretPath(), 'utf8' ) ).toBe( secret );
		if ( process.platform !== 'win32' ) {
			expect( ( await stat( getAdminApiSecretPath() ) ).mode & 0o777 ).toBe( 0o600 );
		}
	} );

	it( 'returns the same secret on every call', async () => {
		const [ first, second ] = await Promise.all( [ getAdminApiSecret(), getAdminApiSecret() ] );

		expect( second ).toBe( first );
		expect( await getAdminApiSecret() ).toBe( first );
	} );

	it( 'gives callers that start together the same secret', async () => {
		const secrets = await Promise.all( Array.from( { length: 20 }, () => getAdminApiSecret() ) );

		expect( new Set( secrets ) ).toEqual(
			new Set( [ await readFile( getAdminApiSecretPath(), 'utf8' ) ] )
		);
	} );

	it( 'never shows an unfinished file to a reader', async () => {
		const seen: string[] = [];
		for ( let round = 0; round < 50; round++ ) {
			await rm( getAdminApiSecretPath(), { force: true } );

			const created = getAdminApiSecret();
			while ( ! existsSync( getAdminApiSecretPath() ) ) {
				await setImmediate();
			}
			seen.push( readFileSync( getAdminApiSecretPath(), 'utf8' ) );
			await created;
		}

		expect( seen.filter( ( content ) => content.length !== 64 ) ).toEqual( [] );
	} );

	it( 'replaces an empty file with one secret for every caller', async () => {
		await mkdir( path.dirname( getAdminApiSecretPath() ), { recursive: true } );
		await writeFile( getAdminApiSecretPath(), '' );

		const secrets = await Promise.all( Array.from( { length: 20 }, () => getAdminApiSecret() ) );

		expect( secrets[ 0 ] ).toMatch( /^[0-9a-f]{64}$/ );
		expect( new Set( secrets ) ).toEqual(
			new Set( [ await readFile( getAdminApiSecretPath(), 'utf8' ) ] )
		);
	} );

	it( 'leaves no other file behind', async () => {
		const secretPath = getAdminApiSecretPath();
		await getAdminApiSecret();

		const files = await readdir( path.dirname( secretPath ) );
		expect( files.filter( ( file ) => file.startsWith( path.basename( secretPath ) ) ) ).toEqual( [
			path.basename( secretPath ),
		] );
	} );
} );
