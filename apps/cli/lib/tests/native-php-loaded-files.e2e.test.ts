import { once } from 'node:events';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import nock from 'nock';
import { expect, it, vi } from 'vitest';
import { ensurePhpBinaryAvailable } from 'cli/lib/dependency-management/php-binary';
import { listLoadedFiles } from 'cli/lib/native-php/antivirus-scan';
import { spawnPhpProcess } from 'cli/lib/native-php/php-process';
import { getLoadedFilesListPaths, getSiteRuntimeDirectory } from 'cli/lib/native-php/site-runtime';
import { writeSiteUrlPrependFile } from 'cli/lib/native-php/site-setup';

const routerPath = path.resolve( import.meta.dirname, '../../php/router.php' );
const phpVersion = resolveSupportedPhpVersion( DEFAULT_PHP_VERSION );
const siteId = 'loaded-files-e2e';

it( 'lists the site files each kind of request loads', { tags: [ 'e2e' ] }, async () => {
	await ensurePhpBinaryAvailable( phpVersion );
	nock.enableNetConnect( '127.0.0.1' );
	const site = fs.realpathSync.native(
		fs.mkdtempSync( path.join( os.tmpdir(), 'studio-loaded-' ) )
	);
	fs.mkdirSync( path.join( site, 'wp-admin' ) );
	fs.writeFileSync( path.join( site, 'plugin.php' ), '<?php' );
	fs.writeFileSync( path.join( site, 'index.php' ), "<?php require __DIR__ . '/plugin.php';" );
	fs.writeFileSync(
		path.join( site, 'wp-admin', 'index.php' ),
		"<?php if ( ! isset( $_COOKIE['in'] ) ) { header( 'Location: /login' ); }"
	);

	// Lists are only kept on Windows.
	const platform = vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
	const lists = getLoadedFilesListPaths( siteId );
	const autoPrependFile = writeSiteUrlPrependFile( siteId, 'http://localhost', undefined, [
		site,
		routerPath,
	] );
	platform.mockRestore();

	const probe = net.createServer().listen( 0, '127.0.0.1' );
	await once( probe, 'listening' );
	const { port } = probe.address() as AddressInfo;
	probe.close();
	const server = spawnPhpProcess( [ '-S', `127.0.0.1:${ port }`, routerPath ], {
		phpVersion,
		siteFolder: site,
		mode: 'no-pipe',
		autoPrependFile,
	} );
	const request = ( url: string, headers = {} ) =>
		fetch( `http://127.0.0.1:${ port }${ url }`, { headers, redirect: 'manual' } );

	try {
		await vi.waitFor( () => request( '/other' ), { timeout: 10_000 } );
		expect( await listLoadedFiles( site, lists.start ) ).toEqual( [] );

		const home = [ path.join( site, 'index.php' ), path.join( site, 'plugin.php' ) ];
		await request( '/', { 'X-Studio-Start-Check': '1' } );
		await vi.waitFor( async () =>
			expect( await listLoadedFiles( site, lists.start ) ).toEqual( home )
		);
		await request( '/' );
		await vi.waitFor( async () =>
			expect( await listLoadedFiles( site, lists.home ) ).toEqual( home )
		);

		// A dashboard that redirects to the login page hasn't loaded, so the next visit counts.
		expect( ( await request( '/wp-admin/' ) ).status ).toBe( 302 );
		await request( '/wp-admin/', { Cookie: 'in=1' } );
		await vi.waitFor( async () =>
			expect( await listLoadedFiles( site, lists.dashboard ) ).toEqual( [
				path.join( site, 'wp-admin', 'index.php' ),
			] )
		);
	} finally {
		server.kill();
		await once( server, 'exit' );
		fs.rmSync( site, { recursive: true, force: true, maxRetries: 5 } );
		fs.rmSync( getSiteRuntimeDirectory( siteId ), { recursive: true, force: true } );
	}
} );
