import path from 'node:path';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import { describe, expect, it } from 'vitest';
import { getNativePhpMyAdminWpEnvPath } from '../phpmyadmin';
import { getSiteRuntimeDirectory } from '../site-runtime';

describe( 'getSiteRuntimeDirectory', () => {
	it( 'keeps the files a running site needs out of the temp folder, which macOS cleans', () => {
		const directory = path.join( getConfigDirectory(), 'site-runtime', 'site-1' );
		expect( getSiteRuntimeDirectory( 'site-1' ) ).toBe( directory );
		expect( path.dirname( getNativePhpMyAdminWpEnvPath( { siteId: 'site-1' } ) ) ).toBe(
			directory
		);
	} );

	it.each( [ '', '.', '..', '../sites', 'a/b' ] )( 'refuses the site ID "%s"', ( siteId ) => {
		expect( () => getSiteRuntimeDirectory( siteId ) ).toThrow( 'Invalid site ID' );
	} );
} );
