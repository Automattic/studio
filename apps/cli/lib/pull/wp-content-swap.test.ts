import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rawWpContentDirectory, toLinkState, toRealState } from 'cli/lib/pull/wp-content-swap';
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

	/** Reprint's layout after a pull: wp-content in raw/, a managed plugin linked next to it. */
	function createLinkStateLayout() {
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
		fs.symlinkSync(
			'../../../wordpress/plugins/akismet',
			path.join( rawWpContent, 'plugins', 'akismet' )
		);
		// A link inside wp-content resolves from either place and is left alone.
		fs.symlinkSync( 'local', path.join( rawWpContent, 'plugins', 'local-alias' ) );
		fs.mkdirSync( session.sitePath, { recursive: true } );
		fs.symlinkSync( path.relative( session.sitePath, rawWpContent ), siteWpContent );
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

	it( 'makes links into raw/ absolute in the real state and restores their exact values in raw/', () => {
		const managedPlugin = createLinkStateLayout();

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
		expect( fs.readlinkSync( path.join( rawWpContent, 'plugins', 'akismet' ) ) ).toBe(
			'../../../wordpress/plugins/akismet'
		);
		expect( fs.readlinkSync( path.join( rawWpContent, 'plugins', 'local-alias' ) ) ).toBe(
			'local'
		);
		expect( fs.existsSync( path.join( session.stateDirectory, 'wp-content-links.json' ) ) ).toBe(
			false
		);

		// And again, as every re-pull does.
		toRealState( session, CONTENT_DIR );
		expect( fs.realpathSync( path.join( siteWpContent, 'plugins', 'akismet' ) ) ).toBe(
			managedPlugin
		);
	} );

	it( 'gives an absolute link into raw/ without a record the relative path to its target', () => {
		const managedPlugin = createLinkStateLayout();
		toRealState( session, CONTENT_DIR );
		fs.rmSync( path.join( session.stateDirectory, 'wp-content-links.json' ) );

		toLinkState( session, CONTENT_DIR );
		const rawLink = path.join( rawWpContent, 'plugins', 'akismet' );
		expect( fs.readlinkSync( rawLink ) ).toBe( '../../../wordpress/plugins/akismet' );
		expect( fs.realpathSync( rawLink ) ).toBe( managedPlugin );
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
