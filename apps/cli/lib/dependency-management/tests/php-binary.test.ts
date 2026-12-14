import {
	resolveSupportedPhpVersion,
	getConfiguredPhpBinaryPackageId,
	getConfiguredPhpBinaryPackageVersion,
	getConfiguredPhpBinaryVersion,
	getPhpBinaryDownloadInfo,
} from '@studio/common/lib/php-binary-metadata';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SupportedPHPVersions } from '@studio/common/types/php-versions';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPhpBinaryPath } from 'cli/lib/dependency-management/paths';
import {
	removeUnusedPhpBuilds,
	resolvePhpBinaryDownloadInfo,
} from 'cli/lib/dependency-management/php-binary';

describe( 'getPhpBinaryDownloadInfo', () => {
	it( 'uses checked-in CDN metadata for a matching URL and SHA', () => {
		expect( getPhpBinaryDownloadInfo( '8.4', 'darwin', 'arm64' ) ).toEqual(
			expect.objectContaining( {
				patchVersion: getConfiguredPhpBinaryVersion( '8.4' ),
				packageId: getConfiguredPhpBinaryPackageId( '8.4' ),
				packageVersion: getConfiguredPhpBinaryPackageVersion( '8.4' ),
				url: expect.stringContaining( '/downloads/wordpress-com-studio-php-cli/mac-silicon/' ),
				sha: expect.stringMatching( /^[a-f0-9]{64}$/ ),
			} )
		);
	} );

	it( 'uses the Windows x64 CDN binary on Windows ARM64', () => {
		expect( getPhpBinaryDownloadInfo( '8.4', 'win32', 'arm64' ) ).toEqual(
			expect.objectContaining( {
				patchVersion: getConfiguredPhpBinaryVersion( '8.4' ),
				packageId: getConfiguredPhpBinaryPackageId( '8.4' ),
				packageVersion: getConfiguredPhpBinaryPackageVersion( '8.4' ),
				url: expect.stringContaining( '/downloads/wordpress-com-studio-php-cli/windows-x64/' ),
				sha: expect.stringMatching( /^[a-f0-9]{64}$/ ),
			} )
		);
	} );

	it( 'returns the configured patch version for a PHP minor', () => {
		expect( getConfiguredPhpBinaryVersion( '8.4' ) ).toMatch( /^\d+\.\d+\.\d+$/ );
	} );

	it( 'returns a package ID composed from the PHP patch and optional package version', () => {
		const patchVersion = getConfiguredPhpBinaryVersion( '8.4' );
		const packageVersion = getConfiguredPhpBinaryPackageVersion( '8.4' );

		expect( getConfiguredPhpBinaryPackageId( '8.4' ) ).toBe(
			packageVersion ? `${ patchVersion }-${ packageVersion }` : patchVersion
		);
	} );

	it( 'returns undefined when metadata is missing for the platform', () => {
		expect( getPhpBinaryDownloadInfo( '8.4', 'aix', 'x64' ) ).toBeUndefined();
	} );

	it( 'resolves older supported PHP versions to the closest native PHP version', () => {
		expect( resolveSupportedPhpVersion( '8.0' ) ).toBe( '8.2' );
	} );
} );

describe( 'resolvePhpBinaryDownloadInfo', () => {
	it( 'rejects with a user-facing unavailable message', async () => {
		await expect( resolvePhpBinaryDownloadInfo( '8.4', 'aix', 'x64' ) ).rejects.toThrow(
			'PHP 8.4 is not available for this platform yet.'
		);
	} );
} );

describe( 'removeUnusedPhpBuilds', () => {
	afterEach( () => {
		vi.unstubAllEnvs();
	} );

	it( 'removes builds that are neither current nor used in the last 30 days, and leftovers', async () => {
		const configDir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-php-bin-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
		const root = path.join( configDir, 'php-bin' );
		const current = SupportedPHPVersions.map( ( version ) =>
			path.basename( path.dirname( getPhpBinaryPath( version ) ) )
		);
		const old = new Date( Date.now() - 31 * 24 * 60 * 60 * 1000 );
		for ( const build of [ ...current, '8.4.1-studio-1', '8.4.2-studio-1', '8.4' ] ) {
			fs.mkdirSync( path.join( root, build, 'ext' ), { recursive: true } );
			fs.writeFileSync( path.join( root, build, 'php' ), '' );
			fs.utimesSync( path.join( root, build ), old, old );
		}
		fs.writeFileSync( path.join( root, 'php' ), '' );
		fs.utimesSync( path.join( root, 'php' ), old, old );
		// Another Studio version still uses this one.
		fs.utimesSync( path.join( root, '8.4.2-studio-1' ), new Date(), new Date() );
		// Left by an earlier removal that Windows interrupted.
		fs.mkdirSync( path.join( root, '8.4.0-studio-1.removing-123' ) );

		expect( await removeUnusedPhpBuilds.needsToRun() ).toBe( true );
		await removeUnusedPhpBuilds.run();

		expect( fs.readdirSync( root ).sort() ).toEqual( [ ...current, '8.4.2-studio-1' ].sort() );
		expect( await removeUnusedPhpBuilds.needsToRun() ).toBe( false );
		fs.rmSync( configDir, { recursive: true, force: true } );
	} );
} );
