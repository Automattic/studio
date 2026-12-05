import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { siteDetailsSchema } from '@studio/common/lib/cli-events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getSiteDetails } from 'cli/lib/site-details';
import { pickPublicSiteFields } from 'cli/lib/site-public-fields';
import {
	getPhpMyAdminSessionPath,
	writeNativePhpMyAdminWpEnv,
	isPhpMyAdminSupported,
} from '../phpmyadmin';

let sitePath: string;
beforeEach( () => {
	sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-phpmyadmin-' ) );
} );
afterEach( () => {
	vi.restoreAllMocks();
	fs.rmSync( sitePath, { recursive: true, force: true } );
} );

function write( name: string ) {
	const file = path.join( sitePath, name );
	fs.mkdirSync( path.dirname( file ), { recursive: true } );
	fs.writeFileSync( file, '' );
}

it( 'keeps fresh SQLite sites startable before wp-config.php exists', () => {
	expect( isPhpMyAdminSupported( { path: sitePath } ) ).toBe( true );
} );

it.each( [
	'wp-content/db.php',
	'wp-content/database/.ht.sqlite',
	'wp-content/mu-plugins/sqlite-database-integration/load.php',
] )( 'keeps repairable SQLite sites available with %s', ( artifact ) => {
	write( 'wp-config.php' );
	write( artifact );
	expect( isPhpMyAdminSupported( { path: sitePath } ) ).toBe( true );
} );

it( 'supports Reprint SQLite sites wired through runtime.php', () => {
	write( 'wp-config.php' );
	expect(
		isPhpMyAdminSupported( { path: sitePath, runtimeBlueprintPath: '/runtime/blueprint.json' } )
	).toBe( true );
} );

it( 'reports an external database consistently in lists and events without caching it', () => {
	write( 'wp-config.php' );
	const site = { id: 'review', name: 'Review', path: sitePath, port: 8881, phpVersion: '8.3' };
	expect( isPhpMyAdminSupported( site ) ).toBe( false );
	expect( pickPublicSiteFields( getSiteDetails( site ) ).phpMyAdminSupported ).toBe( false );
	expect( siteDetailsSchema.parse( getSiteDetails( site ) ).phpMyAdminSupported ).toBe( false );
	write( 'wp-content/db.php' );
	expect( getSiteDetails( site ).phpMyAdminSupported ).toBe( true );
} );

it( 'keeps PHP configuration and sessions behind a private staging directory', async () => {
	vi.spyOn( os, 'tmpdir' ).mockReturnValue( sitePath );
	for ( const name of [ 'studio-phpmyadmin-wp-env', 'studio-phpmyadmin-sessions' ] ) {
		fs.mkdirSync( path.join( sitePath, name ), { mode: 0o777 } );
		fs.writeFileSync( path.join( sitePath, name, 'marker' ), 'untouched' );
	}
	const config = { siteId: 'staging-test', sitePath, port: 8881 };
	const envPath = await writeNativePhpMyAdminWpEnv( config );
	const sessionPath = getPhpMyAdminSessionPath( config );
	const root = path.dirname( path.dirname( envPath ) );
	try {
		expect( root ).not.toBe( path.join( os.tmpdir(), 'studio-phpmyadmin-wp-env' ) );
		expect( path.relative( root, sessionPath ) ).not.toMatch( /^\.\./ );
		if ( process.platform !== 'win32' ) {
			expect( fs.statSync( root ).mode & 0o777 ).toBe( 0o700 );
			expect( fs.statSync( envPath ).mode & 0o777 ).toBe( 0o600 );
		}
		expect( fs.readFileSync( envPath, 'utf8' ) ).toContain( sitePath.replace( /\\/g, '\\\\' ) );
		for ( const name of [ 'studio-phpmyadmin-wp-env', 'studio-phpmyadmin-sessions' ] ) {
			expect( fs.readFileSync( path.join( sitePath, name, 'marker' ), 'utf8' ) ).toBe(
				'untouched'
			);
		}
	} finally {
		fs.rmSync( path.dirname( envPath ), { recursive: true, force: true } );
		fs.rmSync( sessionPath, { recursive: true, force: true } );
	}
} );
