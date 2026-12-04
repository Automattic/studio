import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	rawWpContentDirectory,
	toLinkState,
	toRealState,
	wpContentLink,
} from 'cli/lib/pull/wp-content-swap';
import type { PullSession } from 'cli/lib/pull/pull-session';

const CONTENT_DIR = '/srv/htdocs/wp-content';

describe( 'wp-content swap', () => {
	let root: string;
	let session: PullSession;
	let siteWpContent: string;
	let rawWpContent: string;

	beforeEach( () => {
		// realpath: macOS reports the temporary directory through a /private link.
		root = fs.realpathSync( fs.mkdtempSync( path.join( os.tmpdir(), 'studio-wp-content-swap-' ) ) );
		const technicalSiteDirectory = path.join( root, 'pulls', 'site-id' );
		session = {
			sitePath: path.join( root, 'site' ),
			localUrl: 'http://localhost:8881',
			technicalSiteDirectory,
			rawDirectory: path.join( technicalSiteDirectory, 'raw' ),
			stateDirectory: path.join( technicalSiteDirectory, 'state' ),
			runtimeDirectory: path.join( technicalSiteDirectory, 'runtime' ),
			runtimeBlueprintPath: path.join( technicalSiteDirectory, 'runtime', 'blueprint.json' ),
		};
		siteWpContent = path.join( session.sitePath, 'wp-content' );
		rawWpContent = rawWpContentDirectory( session, CONTENT_DIR );
	} );

	afterEach( () => {
		vi.restoreAllMocks();
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	/**
	 * Reprint's layout after a pull: wp-content in raw/, a managed plugin linked next to it. Reprint
	 * links it with a relative value on Linux and macOS, and with a full path (or a junction, without
	 * the symlink privilege) on Windows.
	 */
	function createLinkStateLayout( managedLink: 'relative' | 'absolute' = 'relative' ) {
		const managedPlugin = path.join(
			session.rawDirectory,
			'srv',
			'wordpress',
			'plugins',
			'akismet'
		);
		fs.mkdirSync( managedPlugin, { recursive: true } );
		fs.writeFileSync( path.join( managedPlugin, 'akismet.php' ), '<?php // managed' );
		fs.mkdirSync( path.join( rawWpContent, 'plugins', 'local' ), { recursive: true } );
		fs.writeFileSync( path.join( rawWpContent, 'plugins', 'local', 'local.php' ), '<?php' );
		if ( managedLink === 'relative' ) {
			fs.symlinkSync(
				path.join( '..', '..', '..', 'wordpress', 'plugins', 'akismet' ),
				path.join( rawWpContent, 'plugins', 'akismet' )
			);
		} else {
			fs.symlinkSync(
				managedPlugin,
				path.join( rawWpContent, 'plugins', 'akismet' ),
				process.platform === 'win32' ? 'junction' : undefined
			);
		}
		// A link inside wp-content resolves from either place and is left alone.
		fs.symlinkSync( 'local', path.join( rawWpContent, 'plugins', 'local-alias' ) );
		fs.mkdirSync( session.sitePath, { recursive: true } );
		const { target, type } = wpContentLink( session.sitePath, rawWpContent );
		fs.symlinkSync( target, siteWpContent, type );
		return managedPlugin;
	}

	it( 'moves wp-content out of raw/ and back, keeping its files', () => {
		createLinkStateLayout();

		expect( toRealState( session, CONTENT_DIR ) ).toBe( true );
		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
		expect( fs.existsSync( rawWpContent ) ).toBe( false );
		expect(
			fs.readFileSync( path.join( siteWpContent, 'plugins', 'local', 'local.php' ), 'utf8' )
		).toBe( '<?php' );

		toLinkState( session, CONTENT_DIR );
		expect( fs.lstatSync( siteWpContent ).isSymbolicLink() ).toBe( true );
		expect( fs.realpathSync( siteWpContent ) ).toBe( rawWpContent );
		expect(
			fs.readFileSync( path.join( rawWpContent, 'plugins', 'local', 'local.php' ), 'utf8' )
		).toBe( '<?php' );
	} );

	it( 'makes relative links into raw/ absolute in the real state and restores their exact values in raw/', () => {
		const managedPlugin = createLinkStateLayout();
		const rawLink = path.join( rawWpContent, 'plugins', 'akismet' );
		// As the platform stores it: Windows reads a relative value back with backslashes.
		const written = fs.readlinkSync( rawLink );

		toRealState( session, CONTENT_DIR );
		const realLink = path.join( siteWpContent, 'plugins', 'akismet' );
		expect( fs.readlinkSync( realLink ) ).toBe(
			path.join( session.rawDirectory, 'srv', 'wordpress', 'plugins', 'akismet' )
		);
		expect( fs.realpathSync( realLink ) ).toBe( managedPlugin );
		expect( fs.readlinkSync( path.join( siteWpContent, 'plugins', 'local-alias' ) ) ).toBe(
			'local'
		);

		toLinkState( session, CONTENT_DIR );
		expect( fs.readlinkSync( rawLink ) ).toBe( written );
		expect( fs.realpathSync( rawLink ) ).toBe( managedPlugin );
		expect( fs.readlinkSync( path.join( rawWpContent, 'plugins', 'local-alias' ) ) ).toBe(
			'local'
		);
		expect( fs.existsSync( path.join( session.stateDirectory, 'wp-content-links.json' ) ) ).toBe(
			false
		);

		// And again, as every re-pull does.
		toRealState( session, CONTENT_DIR );
		expect( fs.realpathSync( realLink ) ).toBe( managedPlugin );
	} );

	it( 'leaves absolute links into raw/ as Reprint wrote them, as it does on Windows', () => {
		const managedPlugin = createLinkStateLayout( 'absolute' );
		const rawLink = path.join( rawWpContent, 'plugins', 'akismet' );
		const written = fs.readlinkSync( rawLink );

		toRealState( session, CONTENT_DIR );
		const realLink = path.join( siteWpContent, 'plugins', 'akismet' );
		expect( fs.readlinkSync( realLink ) ).toBe( written );
		expect( fs.realpathSync( realLink ) ).toBe( managedPlugin );
		expect( fs.existsSync( path.join( session.stateDirectory, 'wp-content-links.json' ) ) ).toBe(
			false
		);

		toLinkState( session, CONTENT_DIR );
		expect( fs.readlinkSync( rawLink ) ).toBe( written );
	} );

	it( 'leaves a recorded link alone once something else has replaced its value', () => {
		const managedPlugin = createLinkStateLayout();
		toRealState( session, CONTENT_DIR );
		const realLink = path.join( siteWpContent, 'plugins', 'akismet' );
		fs.unlinkSync( realLink );
		fs.symlinkSync( path.join( managedPlugin, 'akismet.php' ), realLink );

		toLinkState( session, CONTENT_DIR );
		expect( fs.readlinkSync( path.join( rawWpContent, 'plugins', 'akismet' ) ) ).toBe(
			path.join( managedPlugin, 'akismet.php' )
		);
	} );

	it( 'repairs a site left in the link state', () => {
		createLinkStateLayout();

		expect( toRealState( session, CONTENT_DIR ) ).toBe( true );
		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
		// Nothing to do once the site is back in the real state.
		expect( toRealState( session, CONTENT_DIR ) ).toBe( false );
	} );

	it( 'repairs a move that stopped before the link was created', () => {
		createLinkStateLayout();
		fs.unlinkSync( siteWpContent );

		expect( toRealState( session, CONTENT_DIR ) ).toBe( true );
		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
		expect( fs.existsSync( path.join( siteWpContent, 'plugins', 'local', 'local.php' ) ) ).toBe(
			true
		);
	} );

	it( 'repairs a site whose wp-content link holds an absolute target, as a junction does', () => {
		createLinkStateLayout();
		fs.unlinkSync( siteWpContent );
		fs.symlinkSync(
			rawWpContent,
			siteWpContent,
			process.platform === 'win32' ? 'junction' : undefined
		);

		expect( toRealState( session, CONTENT_DIR ) ).toBe( true );
		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
	} );

	it( 'leaves a site whose wp-content links elsewhere alone', () => {
		const elsewhere = path.join( root, 'elsewhere' );
		fs.mkdirSync( elsewhere, { recursive: true } );
		fs.mkdirSync( session.sitePath, { recursive: true } );
		fs.symlinkSync( elsewhere, siteWpContent );

		expect( toRealState( session, CONTENT_DIR ) ).toBe( false );
		expect( fs.readlinkSync( siteWpContent ) ).toBe( elsewhere );
	} );

	it( 'refuses to link when raw/ already holds a wp-content', () => {
		fs.mkdirSync( siteWpContent, { recursive: true } );
		fs.mkdirSync( path.join( rawWpContent, 'plugins' ), { recursive: true } );

		expect( () => toLinkState( session, CONTENT_DIR ) ).toThrow( /Both/ );
		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
	} );

	it( 'fails clearly instead of copying when wp-content and raw/ are on different disks', () => {
		fs.mkdirSync( path.join( siteWpContent, 'plugins' ), { recursive: true } );
		vi.spyOn( fs, 'renameSync' ).mockImplementation( () => {
			throw Object.assign( new Error( 'EXDEV: cross-device link not permitted' ), {
				code: 'EXDEV',
			} );
		} );

		expect( () => toLinkState( session, CONTENT_DIR ) ).toThrow( /different disks/ );
		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
	} );
} );

describe( 'wpContentLink', () => {
	it( 'links with a relative value on Linux and macOS, as flat-docroot does', () => {
		expect(
			wpContentLink(
				'/home/me/Studio/site',
				'/home/me/.studio/pulls/id/raw/srv/htdocs/wp-content',
				'linux'
			)
		).toEqual( { target: '../../.studio/pulls/id/raw/srv/htdocs/wp-content' } );
	} );

	it( 'links with a junction to the absolute path on Windows, which needs no symlink privilege', () => {
		expect(
			wpContentLink(
				'C:\\Users\\me\\Studio\\site',
				'C:\\Users\\me\\.studio\\pulls\\id\\raw\\srv\\htdocs\\wp-content',
				'win32'
			)
		).toEqual( {
			target: 'C:\\Users\\me\\.studio\\pulls\\id\\raw\\srv\\htdocs\\wp-content',
			type: 'junction',
		} );
	} );
} );
