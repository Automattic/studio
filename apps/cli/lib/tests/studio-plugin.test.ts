import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_COPY_ARCHIVE_PATH, prepareStudioPlugin } from 'cli/lib/studio-plugin';

vi.mock( 'cli/lib/dependency-management/paths', () => ( {
	getBundledStudioPluginPath: () =>
		path.join( import.meta.dirname, '..', '..', 'php', 'wp-studio' ),
} ) );

describe( 'prepareStudioPlugin', () => {
	let siteFolder: string;
	const siteDatabase = () => path.join( siteFolder, 'wp-content', 'database', '.ht.sqlite' );
	const readOption = ( file: string, name: string ) => {
		const db = new DatabaseSync( file, { readOnly: true } );
		const row = db
			.prepare( 'SELECT option_value FROM stp_options WHERE option_name = ?' )
			.get( name ) as { option_value: string } | undefined;
		db.close();
		return row?.option_value;
	};

	beforeEach( () => {
		siteFolder = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-plugin-site-' ) );
		fs.writeFileSync( path.join( siteFolder, 'wp-config.php' ), "<?php $table_prefix = 'stp_';" );
		fs.mkdirSync( path.dirname( siteDatabase() ), { recursive: true } );
		const database = new DatabaseSync( siteDatabase() );
		database.exec(
			"CREATE TABLE stp_options ( option_name TEXT, option_value TEXT, autoload TEXT ); INSERT INTO stp_options VALUES ( 'active_plugins', 'a:1:{i:0;s:19:\"akismet/akismet.php\";}', 'yes' );"
		);
		database.close();
	} );

	afterEach( () => {
		fs.rmSync( siteFolder, { recursive: true, force: true } );
	} );

	it( 'ships the plugin and the copy, switched on with their links in a copy of the database', async () => {
		let copy: string;
		{
			await using plugin = await prepareStudioPlugin(
				siteFolder,
				{ href: 'https://wordpress.studio/', remixHref: 'https://wordpress.studio/remix/site/' },
				'/tmp/remix.zip'
			);
			const names = plugin.files.map( ( file ) => file.name );
			expect( names ).toEqual(
				expect.arrayContaining( [
					'wp-content/plugins/wp-studio/wp-studio.php',
					'wp-content/plugins/wp-studio/preview/bar.js',
					PREVIEW_COPY_ARCHIVE_PATH,
				] )
			);
			copy = plugin.files.find(
				( file ) => file.name === 'wp-content/database/.ht.sqlite'
			)!.sourcePath;

			expect( readOption( copy, 'active_plugins' ) ).toBe(
				'a:2:{i:0;s:19:"akismet/akismet.php";i:1;s:23:"wp-studio/wp-studio.php";}'
			);
			expect( JSON.parse( readOption( copy, 'wp_studio_preview' )! ) ).toEqual( {
				href: 'https://wordpress.studio/',
				remix: 'https://wordpress.studio/remix/site/',
			} );
			expect( readOption( siteDatabase(), 'active_plugins' ) ).toBe(
				'a:1:{i:0;s:19:"akismet/akismet.php";}'
			);
			expect( readOption( siteDatabase(), 'wp_studio_preview' ) ).toBeUndefined();
		}
		expect( fs.existsSync( copy ) ).toBe( false );
	} );

	it( 'leaves WordPress Remix out of the links when the preview carries no copy', async () => {
		await using plugin = await prepareStudioPlugin( siteFolder, {
			href: 'https://wordpress.studio/',
			remixHref: 'https://wordpress.studio/remix/site/',
		} );
		const copy = plugin.files.find( ( file ) => file.name === 'wp-content/database/.ht.sqlite' )!;
		expect( plugin.files.map( ( file ) => file.name ) ).not.toContain( PREVIEW_COPY_ARCHIVE_PATH );
		expect( JSON.parse( readOption( copy.sourcePath, 'wp_studio_preview' )! ).remix ).toBe( '' );
	} );
} );
