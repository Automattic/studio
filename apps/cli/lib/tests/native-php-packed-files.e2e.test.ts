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
import {
	claimPackedFiles,
	refreshPackedFiles,
	releasePackedFiles,
} from 'cli/lib/native-php/antivirus-scan';
import { spawnPhpProcess } from 'cli/lib/native-php/php-process';
import {
	getLoadedFilesListPaths,
	getPackedFilesIndexPath,
	getSiteRuntimeDirectory,
} from 'cli/lib/native-php/site-runtime';
import { writeSiteUrlPrependFile } from 'cli/lib/native-php/site-setup';

const routerPath = path.resolve( import.meta.dirname, '../../php/router.php' );
const phpVersion = resolveSupportedPhpVersion( DEFAULT_PHP_VERSION );
const siteId = 'packed-files-e2e';
const minuteAgo = new Date( Date.now() - 60_000 );

function write( file: string, contents: string, modified = minuteAgo ) {
	fs.writeFileSync( file, contents );
	fs.utimesSync( file, modified, modified );
}

it(
	'starts a site from its packed files while they are current',
	{ tags: [ 'e2e' ], timeout: 30_000 },
	async () => {
		await ensurePhpBinaryAvailable( phpVersion );
		nock.enableNetConnect( '127.0.0.1' );
		const root = fs.realpathSync.native(
			fs.mkdtempSync( path.join( os.tmpdir(), 'studio-packed-' ) )
		);
		const site = path.join( root, 'site' );
		const index = path.join( site, 'index.php' );
		const plugin = path.join( site, 'plugin.php' );
		const outside = path.join( root, 'outside.php' );
		const config = path.join( site, 'wp-config.php' );
		fs.mkdirSync( site );
		write(
			index,
			"<?php set_error_handler( fn() => print 'warning' ); is_file( __DIR__ . '/none' ); require __DIR__ . '/plugin.php'; file_put_contents( __DIR__ . '/log', 'x' );"
		);
		write( plugin, "<?php echo 'old';" );
		write( outside, '<?php' );
		write( config, '<?php' );

		const lists = getLoadedFilesListPaths( siteId );
		const packedFiles = () =>
			Object.keys(
				JSON.parse( fs.readFileSync( getPackedFilesIndexPath( siteId ), 'utf8' ) ).files
			);
		const refresh = () =>
			refreshPackedFiles( site, phpVersion, siteId, new AbortController().signal );
		const slashes = ( file: string ) => file.replace( /\\/g, '/' );

		// Sites are only packed on Windows.
		const platform = vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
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
		const page = async ( headers = {} ) =>
			( await fetch( `http://127.0.0.1:${ port }/`, { headers } ) ).text();
		const startCheck = () => page( { 'X-Studio-Start-Check': '1' } );

		try {
			// The site writes the list, so it could name any file. wp-config.php can hold secrets.
			fs.writeFileSync( lists.start, [ index, plugin, outside, config ].join( '\n' ) );
			expect( await refresh() ).toBe( false );
			expect( packedFiles() ).toEqual( [ index, plugin ].map( slashes ) );

			// The same size and time: only the ZIP still has the old contents.
			write( plugin, "<?php echo 'new';" );
			await vi.waitFor( startCheck, { timeout: 10_000 } );
			expect( await startCheck() ).toBe( 'old' );
			// Every later request uses OPcache's copy, so it doesn't open the file either.
			expect( await page() ).toBe( 'old' );
			expect( fs.readFileSync( path.join( site, 'log' ), 'utf8' ) ).toBe( 'x' );

			// The background check compares contents, and packs the file again.
			expect( await refresh() ).toBe( true );
			expect( await refresh() ).toBe( false );

			// OPcache checks a file for changes every two seconds.
			write( plugin, "<?php echo 'changed';", new Date( Date.now() - 30_000 ) );
			await vi.waitFor( async () => expect( await startCheck() ).toBe( 'changed' ), {
				timeout: 10_000,
				interval: 250,
			} );

			// What PHP sees when antivirus software blocks a file.
			if ( process.platform !== 'win32' && process.getuid?.() !== 0 ) {
				fs.chmodSync( plugin, 0 );
				expect( await refresh() ).toBe( true );
				expect( packedFiles() ).toEqual( [ slashes( index ) ] );
			}

			// A start that never finished may have failed because of the ZIP.
			vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
			expect( await claimPackedFiles( siteId ) ).toBe( true );
			await releasePackedFiles( siteId );
			expect( await claimPackedFiles( siteId ) ).toBe( true );
			expect( await claimPackedFiles( siteId ) ).toBe( false );
			expect( fs.existsSync( getPackedFilesIndexPath( siteId ) ) ).toBe( false );
		} finally {
			vi.restoreAllMocks();
			server.kill();
			await once( server, 'exit' );
			fs.rmSync( root, { recursive: true, force: true, maxRetries: 5 } );
			fs.rmSync( getSiteRuntimeDirectory( siteId ), { recursive: true, force: true } );
		}
	}
);
