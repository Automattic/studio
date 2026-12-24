import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { siteDetailsSchema } from '@studio/common/lib/cli-events';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { getSiteDetails } from 'cli/lib/site-details';
import { pickPublicSiteFields } from 'cli/lib/site-public-fields';
import { isPhpMyAdminSupported } from '../phpmyadmin';

let sitePath: string;
beforeEach( () => {
	sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-phpmyadmin-' ) );
} );
afterEach( () => fs.rmSync( sitePath, { recursive: true, force: true } ) );

function write( name: string, content = '' ) {
	const file = path.join( sitePath, name );
	fs.mkdirSync( path.dirname( file ), { recursive: true } );
	fs.writeFileSync( file, content );
}

it( 'keeps fresh SQLite sites startable before wp-config.php exists', () => {
	expect( isPhpMyAdminSupported( { path: sitePath } ) ).toBe( true );
} );

it.each( [
	[ 'wp-content/db.php', "<?php define( 'SQLITE_DB_DROPIN_VERSION', '1.8.0' );" ],
	[ 'wp-content/database/.ht.sqlite', '' ],
	[ 'wp-content/mu-plugins/sqlite-database-integration/load.php', '' ],
] )( 'keeps repairable SQLite sites available with %s', ( artifact, content ) => {
	write( 'wp-config.php' );
	write( artifact, content );
	expect( isPhpMyAdminSupported( { path: sitePath } ) ).toBe( true );
} );

it( 'reports an external database consistently in lists and events without caching it', () => {
	write( 'wp-config.php' );
	const site = { id: 'review', name: 'Review', path: sitePath, port: 8881, phpVersion: '8.3' };
	expect( isPhpMyAdminSupported( site ) ).toBe( false );
	const mysqlFields = { phpMyAdminSupported: false, databaseEngine: 'mysql' };
	expect( pickPublicSiteFields( getSiteDetails( site ) ) ).toMatchObject( mysqlFields );
	expect( siteDetailsSchema.parse( getSiteDetails( site ) ) ).toMatchObject( mysqlFields );
	write( 'wp-content/database/.ht.sqlite' );
	expect( getSiteDetails( site ).phpMyAdminSupported ).toBe( true );
	expect( getSiteDetails( site ) ).not.toHaveProperty( 'databaseEngine' );
} );
