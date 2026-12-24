import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSiteFacts } from '@studio/agent/node/site-facts';

describe( 'readSiteFacts', () => {
	let site: string;

	beforeEach( () => {
		site = fs.mkdtempSync( path.join( os.tmpdir(), 'site-facts-' ) );
	} );

	afterEach( () => fs.rmSync( site, { recursive: true, force: true } ) );

	function writeSite( {
		version,
		defaultTheme,
		prefix = 'wp_',
		options,
	}: {
		version?: string;
		defaultTheme?: string;
		prefix?: string;
		options?: Record< string, string >;
	} ) {
		fs.mkdirSync( path.join( site, 'wp-includes' ), { recursive: true } );
		if ( version ) {
			fs.writeFileSync(
				path.join( site, 'wp-includes', 'version.php' ),
				`<?php\n$wp_version = '${ version }';\n`
			);
		}
		if ( defaultTheme ) {
			fs.writeFileSync(
				path.join( site, 'wp-includes', 'default-constants.php' ),
				`<?php\n\tif ( ! defined( 'WP_DEFAULT_THEME' ) ) {\n\t\tdefine( 'WP_DEFAULT_THEME', '${ defaultTheme }' );\n\t}\n`
			);
		}
		fs.writeFileSync(
			path.join( site, 'wp-config.php' ),
			`<?php\n$table_prefix = '${ prefix }';\n`
		);
		if ( options ) {
			fs.mkdirSync( path.join( site, 'wp-content', 'database' ), { recursive: true } );
			const db = new DatabaseSync( path.join( site, 'wp-content', 'database', '.ht.sqlite' ) );
			db.exec( `CREATE TABLE ${ prefix }options (option_name TEXT, option_value TEXT)` );
			const insert = db.prepare( `INSERT INTO ${ prefix }options VALUES (?, ?)` );
			for ( const [ name, value ] of Object.entries( options ) ) {
				insert.run( name, value );
			}
			db.close();
		}
	}

	it.each( [
		[
			'the default theme active',
			{
				version: '7.2',
				defaultTheme: 'ipsum',
				options: { stylesheet: 'ipsum', template: 'ipsum' },
			},
			[ 'WordPress 7.2.', "Active theme: ipsum, WordPress 7.2's default theme." ],
		],
		[
			"a child theme, under the site's table prefix",
			{
				version: '7.2',
				defaultTheme: 'ipsum',
				prefix: 'abc_',
				options: { stylesheet: 'eval-child', template: 'ipsum' },
			},
			[
				'WordPress 7.2.',
				"Active theme: eval-child; a child theme of ipsum, WordPress 7.2's default theme.",
			],
		],
		[ 'no default-constants.php', { version: '7.2', options: {} }, [ 'WordPress 7.2.' ] ],
		[ 'nothing readable', { options: {} }, [] ],
		[
			'a MySQL database',
			{ version: '7.2' },
			[ 'WordPress 7.2.', expect.stringContaining( 'MySQL server' ) ],
		],
	] )( 'states the facts of a local site with %s', async ( _, files, facts ) => {
		writeSite( files );
		expect( await readSiteFacts( site ) ).toEqual( facts );
	} );
} );
