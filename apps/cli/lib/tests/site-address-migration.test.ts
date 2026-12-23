import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { runWpCliCommand, WpCliResponse } from '../run-wp-cli-command';
import { backUpSiteDatabase, restoreSiteDatabase } from '../site-address-migration';
import type { ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( '../run-wp-cli-command', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('../run-wp-cli-command') >() ),
	runWpCliCommand: vi.fn(),
} ) );

afterEach( () => vi.unstubAllEnvs() );

it( 'exports and restores through PHP when the MySQL clients are unavailable', async () => {
	const configDir = await mkdtemp( path.join( tmpdir(), 'studio-port-mysql-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
	const site: ConfigSite = {
		id: 'mysql-site',
		name: 'MySQL site',
		path: '/sites/mysql',
		port: 8881,
		phpVersion: '8.4',
	};
	const ok = ( stdout = '' ) => ( {
		[ Symbol.dispose ]() {},
		response: new WpCliResponse(
			Readable.from( [ stdout ] ),
			Readable.from( [] ),
			Promise.resolve( 0 )
		),
	} );
	vi.mocked( runWpCliCommand )
		.mockResolvedValueOnce( ok( '{"sqliteFile":null,"hasSqlClients":false}' ) )
		.mockResolvedValueOnce( ok( 'wp_posts,wp_options' ) )
		.mockResolvedValueOnce( ok() )
		.mockResolvedValueOnce( ok() );

	try {
		const backup = await backUpSiteDatabase( site );
		const backupFile = path.join( backup.folder, 'backup.sql' );
		expect( runWpCliCommand ).toHaveBeenNthCalledWith(
			3,
			site,
			[ 'eval', expect.stringContaining( 'mysqli_query' ), '--skip-plugins', '--skip-themes' ],
			expect.objectContaining( {
				env: { STUDIO_FILE: backupFile, STUDIO_TABLES: 'wp_posts,wp_options' },
			} )
		);
		await restoreSiteDatabase( site, backup );
		expect( runWpCliCommand ).toHaveBeenNthCalledWith(
			4,
			site,
			[ 'eval', expect.stringContaining( 'mysqli_query' ), '--skip-plugins', '--skip-themes' ],
			expect.objectContaining( { env: { STUDIO_FILE: backupFile } } )
		);
	} finally {
		await rm( configDir, { recursive: true, force: true } );
	}
} );
