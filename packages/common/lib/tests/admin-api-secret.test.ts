import { readFile, rm, stat } from 'fs/promises';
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
} );
