import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
	prepareSpareWordPress,
	takeSpareWordPress,
	stopPreparingAndUpdateServerFiles,
	stopPreparingWhileSiteStarts,
} from '../spare-wordpress';

vi.mock( 'cli/lib/dependency-management/setup' );
// The real lock, which the test setup replaces.
vi.unmock( 'proper-lockfile' );

let home: string;
let site: string;
let serverFiles: string;

function installLatest( version: string ) {
	const wpIncludes = path.join( serverFiles, 'wordpress-versions/latest/wp-includes' );
	fs.mkdirSync( wpIncludes, { recursive: true } );
	fs.writeFileSync( path.join( wpIncludes, 'version.php' ), `<?php $wp_version = '${ version }';` );
}

const siteVersion = () =>
	fs.readFileSync( path.join( site, 'wp-includes/version.php' ), 'utf8' ).match( /'(.+)'/ )?.[ 1 ];

beforeEach( () => {
	home = fs.mkdtempSync( path.join( os.tmpdir(), 'spare-wordpress-' ) );
	serverFiles = path.join( home, '.studio/server-files' );
	site = path.join( home, 'Studio/site' );
	fs.mkdirSync( site, { recursive: true } );
	vi.stubEnv( 'DEV_CONFIG_DIR', path.join( home, '.studio' ) );
	vi.spyOn( os, 'homedir' ).mockReturnValue( home );
	vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
	installLatest( '7.0' );
} );

afterEach( () => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	fs.rmSync( home, { recursive: true, force: true } );
} );

it( 'gives the spare to one site', async () => {
	await prepareSpareWordPress();

	expect( await takeSpareWordPress( site ) ).toBe( true );
	expect( siteVersion() ).toBe( '7.0' );
	expect( await takeSpareWordPress( path.join( home, 'Studio/other' ) ) ).toBe( false );
} );

it( 'replaces a spare of an older WordPress', async () => {
	await prepareSpareWordPress();
	installLatest( '7.1' );
	expect( await takeSpareWordPress( site ) ).toBe( false );

	await prepareSpareWordPress();
	expect( fs.readdirSync( path.join( serverFiles, 'spare-wordpress' ) ) ).toEqual( [ '7.1' ] );
	expect( await takeSpareWordPress( site ) ).toBe( true );
	expect( siteVersion() ).toBe( '7.1' );
} );

it( 'ignores and cleans up an interrupted preparation', async () => {
	const partial = path.join( serverFiles, 'spare-wordpress/7.0.partial' );
	fs.mkdirSync( partial, { recursive: true } );
	expect( await takeSpareWordPress( site ) ).toBe( false );

	await prepareSpareWordPress();
	expect( fs.existsSync( partial ) ).toBe( false );
	expect( await takeSpareWordPress( site ) ).toBe( true );
} );

it( 'keeps the spare for a site in the user folder', async () => {
	await prepareSpareWordPress();
	vi.mocked( os.homedir ).mockReturnValue( path.join( home, 'someone' ) );

	expect( await takeSpareWordPress( site ) ).toBe( false );
} );

it( 'waits for a starting site', async () => {
	const allowPreparing = await stopPreparingWhileSiteStarts();
	await prepareSpareWordPress();
	expect( await takeSpareWordPress( site ) ).toBe( false );

	await allowPreparing();
	await prepareSpareWordPress();
	expect( await takeSpareWordPress( site ) ).toBe( true );
} );

it( 'has a new site stop a preparation and finish its copy', async () => {
	const latest = path.join( serverFiles, 'wordpress-versions/latest' );
	for ( let index = 0; index < 2000; index++ ) {
		fs.writeFileSync( path.join( latest, `file-${ index }.txt` ), 'WordPress' );
	}
	const preparation = prepareSpareWordPress();
	await vi.waitFor( () =>
		expect( fs.existsSync( path.join( serverFiles, 'spare-wordpress/7.0.partial' ) ) ).toBe( true )
	);

	await stopPreparingAndUpdateServerFiles();
	await preparation;
	const [ left ] = fs.readdirSync( path.join( serverFiles, 'spare-wordpress' ) );
	expect( left ).toBe( '7.0.unfinished' );

	expect( await takeSpareWordPress( site ) ).toBe( true );
	expect( fs.readdirSync( site ).sort() ).toEqual( fs.readdirSync( latest ).sort() );
	expect( siteVersion() ).toBe( '7.0' );
} );
