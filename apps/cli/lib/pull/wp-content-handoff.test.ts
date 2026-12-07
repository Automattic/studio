import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	cloneSiteWpContent,
	copyMethod,
	copyTree,
	discardRawWpContent,
	handWpContentToReprint,
	linkType,
	rawWpContentDirectory,
	repairWpContent,
	replaceSiteWpContent,
	takeWpContentFromReprint,
} from 'cli/lib/pull/wp-content-handoff';
import type { PullSession } from 'cli/lib/pull/pull-session';

const CONTENT_DIR = '/srv/htdocs/wp-content';

let root: string;

beforeEach( () => {
	// realpath: macOS reports the temporary directory through a /private link.
	root = fs.realpathSync(
		fs.mkdtempSync( path.join( os.tmpdir(), 'studio-wp-content-handoff-' ) )
	);
} );

afterEach( () => {
	fs.rmSync( root, { recursive: true, force: true } );
} );

describe( 'copyMethod', () => {
	it( 'clones with cp on macOS, where Node cannot clone', () => {
		expect( copyMethod( 'darwin' ) ).toBe( 'cp-clone' );
	} );

	it( 'uses Node elsewhere, which clones where the filesystem can', () => {
		expect( copyMethod( 'linux' ) ).toBe( 'node' );
		expect( copyMethod( 'win32' ) ).toBe( 'node' );
	} );
} );

describe( 'linkType', () => {
	it( 'lets the platform decide outside Windows', () => {
		expect( linkType( '../plugins/a', true, 'linux' ) ).toBeUndefined();
		expect( linkType( '/srv/plugins/a', true, 'darwin' ) ).toBeUndefined();
	} );

	it( 'makes a link to a directory with an absolute target a junction on Windows', () => {
		expect( linkType( 'C:\\Users\\me\\.studio\\pulls\\id\\raw\\wordpress', true, 'win32' ) ).toBe(
			'junction'
		);
	} );

	it( 'keeps relative directory links and file links as symlinks on Windows', () => {
		expect( linkType( '..\\plugins\\a', true, 'win32' ) ).toBe( 'dir' );
		expect( linkType( 'C:\\Users\\me\\file.php', false, 'win32' ) ).toBe( 'file' );
	} );
} );

describe.each( [
	[ 'the platform default', process.platform ],
	[ 'Node', 'linux' as NodeJS.Platform ],
] )( 'copyTree with %s', ( _name, platform ) => {
	it( 'copies files with their times, and links as links with their values', () => {
		const source = path.join( root, 'source' );
		fs.mkdirSync( path.join( source, 'plugins', 'local' ), { recursive: true } );
		const file = path.join( source, 'plugins', 'local', 'local.php' );
		fs.writeFileSync( file, '<?php' );
		const mtime = new Date( '2020-01-01T00:00:00Z' );
		fs.utimesSync( file, mtime, mtime );
		fs.symlinkSync( 'local', path.join( source, 'plugins', 'alias' ) );
		fs.symlinkSync( path.join( root, 'elsewhere' ), path.join( source, 'plugins', 'dangling' ) );

		const destination = path.join( root, 'nested', 'destination' );
		copyTree( source, destination, platform );

		const copied = path.join( destination, 'plugins', 'local', 'local.php' );
		expect( fs.readFileSync( copied, 'utf8' ) ).toBe( '<?php' );
		expect( fs.statSync( copied ).mtime.getTime() ).toBe( mtime.getTime() );
		expect( fs.readlinkSync( path.join( destination, 'plugins', 'alias' ) ) ).toBe( 'local' );
		expect( fs.readlinkSync( path.join( destination, 'plugins', 'dangling' ) ) ).toBe(
			path.join( root, 'elsewhere' )
		);
		// The copy is independent of its source.
		fs.writeFileSync( copied, 'changed' );
		expect( fs.readFileSync( file, 'utf8' ) ).toBe( '<?php' );
	} );
} );

describe( 'wp-content hand-off', () => {
	let session: PullSession;
	let siteWpContent: string;
	let rawWpContent: string;
	let managedPlugin: string;

	beforeEach( () => {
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
		managedPlugin = path.join( session.rawDirectory, 'srv', 'wordpress', 'plugins', 'akismet' );
		fs.mkdirSync( managedPlugin, { recursive: true } );
		fs.writeFileSync( path.join( managedPlugin, 'akismet.php' ), '<?php // managed' );
	} );

	/**
	 * Reprint's wp-content after a pull. It links a managed plugin with a relative value on Linux
	 * and macOS, and with a full path (or a junction) on Windows.
	 */
	function createRawWpContent( managedLink: 'relative' | 'absolute' = 'relative' ) {
		fs.mkdirSync( path.join( rawWpContent, 'plugins', 'pulled' ), { recursive: true } );
		fs.mkdirSync( path.join( rawWpContent, 'database' ), { recursive: true } );
		fs.writeFileSync( path.join( rawWpContent, 'database', '.ht.sqlite' ), 'pulled database' );
		fs.symlinkSync(
			managedLink === 'relative'
				? path.join( '..', '..', '..', 'wordpress', 'plugins', 'akismet' )
				: managedPlugin,
			path.join( rawWpContent, 'plugins', 'akismet' ),
			process.platform === 'win32' && managedLink === 'absolute' ? 'junction' : undefined
		);
		fs.symlinkSync( 'pulled', path.join( rawWpContent, 'plugins', 'alias' ) );
		return fs.readlinkSync( path.join( rawWpContent, 'plugins', 'akismet' ) );
	}

	function handIn() {
		expect( cloneSiteWpContent( session, CONTENT_DIR ) ).toBe( true );
		expect( handWpContentToReprint( session, CONTENT_DIR ) ).toBe( 'moved' );
	}

	function handBack() {
		expect( takeWpContentFromReprint( session, CONTENT_DIR ) ).toBe( true );
		replaceSiteWpContent( session );
	}

	it( 'moves the site’s wp-content into raw/, keeping its files’ inodes, and leaves a copy', () => {
		const file = path.join( siteWpContent, 'plugins', 'mine', 'mine.php' );
		fs.mkdirSync( path.dirname( file ), { recursive: true } );
		fs.writeFileSync( file, '<?php' );
		const before = fs.statSync( file );

		handIn();

		const moved = fs.statSync( path.join( rawWpContent, 'plugins', 'mine', 'mine.php' ) );
		expect( moved.ino ).toBe( before.ino );
		expect( moved.ctimeMs ).toBe( before.ctimeMs );
		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
		expect( fs.statSync( file ).ino ).not.toBe( before.ino );
		expect( fs.readFileSync( file, 'utf8' ) ).toBe( '<?php' );
		expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
	} );

	it( 'moves Reprint’s wp-content back, replacing the copy and leaving none in raw/', () => {
		fs.mkdirSync( path.join( siteWpContent, 'plugins', 'old' ), { recursive: true } );
		handIn();
		fs.rmSync( path.join( rawWpContent, 'plugins', 'old' ), { recursive: true } );
		createRawWpContent();
		const pulled = fs.statSync( path.join( rawWpContent, 'database', '.ht.sqlite' ) );

		handBack();

		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
		expect( fs.readdirSync( path.join( siteWpContent, 'plugins' ) ).sort() ).toEqual( [
			'akismet',
			'alias',
			'pulled',
		] );
		const database = fs.statSync( path.join( siteWpContent, 'database', '.ht.sqlite' ) );
		expect( database.ino ).toBe( pulled.ino );
		expect( fs.existsSync( rawWpContent ) ).toBe( false );
		expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
	} );

	it( 'makes relative links into raw/ absolute in the site and restores their exact values in raw/', () => {
		const written = createRawWpContent();

		handBack();
		const siteLink = path.join( siteWpContent, 'plugins', 'akismet' );
		expect( fs.readlinkSync( siteLink ) ).toBe(
			path.join( session.rawDirectory, 'srv', 'wordpress', 'plugins', 'akismet' )
		);
		expect( fs.realpathSync( siteLink ) ).toBe( managedPlugin );
		// A link inside wp-content keeps its relative value.
		expect( fs.readlinkSync( path.join( siteWpContent, 'plugins', 'alias' ) ) ).toBe( 'pulled' );

		handIn();
		const rawLink = path.join( rawWpContent, 'plugins', 'akismet' );
		expect( fs.readlinkSync( rawLink ) ).toBe( written );
		expect( fs.realpathSync( rawLink ) ).toBe( managedPlugin );
		// The site's copy keeps the absolute value while Reprint has the original.
		expect( fs.readlinkSync( siteLink ) ).toBe(
			path.join( session.rawDirectory, 'srv', 'wordpress', 'plugins', 'akismet' )
		);

		// And again, as every re-pull does.
		handBack();
		expect( fs.realpathSync( siteLink ) ).toBe( managedPlugin );
	} );

	it( 'leaves absolute links as Reprint wrote them, as it does on Windows', () => {
		const written = createRawWpContent( 'absolute' );

		handBack();
		expect( fs.readlinkSync( path.join( siteWpContent, 'plugins', 'akismet' ) ) ).toBe( written );
		expect( fs.existsSync( path.join( session.stateDirectory, 'wp-content-links.json' ) ) ).toBe(
			false
		);

		handIn();
		expect( fs.readlinkSync( path.join( rawWpContent, 'plugins', 'akismet' ) ) ).toBe( written );
	} );

	it( 'keeps the wp-content an interrupted pull left in raw/ for Reprint', () => {
		fs.mkdirSync( path.join( siteWpContent, 'plugins', 'copy' ), { recursive: true } );
		createRawWpContent();

		expect( cloneSiteWpContent( session, CONTENT_DIR ) ).toBe( false );
		expect( fs.existsSync( path.join( rawWpContent, 'plugins', 'pulled' ) ) ).toBe( true );

		handBack();
		expect( fs.readdirSync( path.join( siteWpContent, 'plugins' ) ).sort() ).toEqual( [
			'akismet',
			'alias',
			'pulled',
		] );
	} );

	it( 'replaces a site wp-content that links into raw/ with Reprint’s', () => {
		createRawWpContent();
		fs.mkdirSync( session.sitePath, { recursive: true } );
		fs.symlinkSync(
			path.relative( session.sitePath, rawWpContent ),
			siteWpContent,
			process.platform === 'win32' ? 'junction' : undefined
		);

		expect( cloneSiteWpContent( session, CONTENT_DIR ) ).toBe( false );
		discardRawWpContent( session, CONTENT_DIR );
		expect( fs.existsSync( path.join( rawWpContent, 'plugins', 'pulled' ) ) ).toBe( true );

		handBack();
		expect( fs.lstatSync( siteWpContent ).isDirectory() ).toBe( true );
		expect( fs.existsSync( path.join( siteWpContent, 'plugins', 'pulled' ) ) ).toBe( true );
		expect( fs.existsSync( rawWpContent ) ).toBe( false );
	} );

	it( 'copies instead of moving when the site is on another filesystem than raw/', () => {
		fs.mkdirSync( path.join( siteWpContent, 'plugins', 'mine' ), { recursive: true } );
		const rename = fs.renameSync;
		vi.spyOn( fs, 'renameSync' ).mockImplementation( ( from, to ) => {
			const crosses = [ from, to ].map( ( entry ) =>
				String( entry ).startsWith( session.technicalSiteDirectory )
			);
			if ( crosses[ 0 ] !== crosses[ 1 ] ) {
				throw Object.assign( new Error( 'EXDEV' ), { code: 'EXDEV' } );
			}
			rename( from, to );
		} );
		try {
			expect( cloneSiteWpContent( session, CONTENT_DIR ) ).toBe( true );
			expect( handWpContentToReprint( session, CONTENT_DIR ) ).toBe( 'copied' );
			expect( fs.existsSync( path.join( rawWpContent, 'plugins', 'mine' ) ) ).toBe( true );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );

			createRawWpContent();
			handBack();
			expect( fs.readdirSync( path.join( siteWpContent, 'plugins' ) ).sort() ).toEqual( [
				'akismet',
				'alias',
				'mine',
				'pulled',
			] );
			expect( fs.existsSync( rawWpContent ) ).toBe( false );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
		} finally {
			vi.restoreAllMocks();
		}
	} );

	it( 'leaves the site’s wp-content alone when Reprint has none', () => {
		fs.mkdirSync( path.join( siteWpContent, 'plugins', 'mine' ), { recursive: true } );

		expect( takeWpContentFromReprint( session, CONTENT_DIR ) ).toBe( false );
		expect( fs.existsSync( path.join( siteWpContent, 'plugins', 'mine' ) ) ).toBe( true );
	} );

	describe( 'repairWpContent', () => {
		beforeEach( () => {
			fs.mkdirSync( path.join( siteWpContent, 'plugins', 'mine' ), { recursive: true } );
		} );

		function sitePlugins() {
			return fs.readdirSync( path.join( siteWpContent, 'plugins' ) ).sort();
		}

		it( 'deletes a copy that stopped partway, keeping the site’s wp-content', () => {
			fs.mkdirSync( path.join( session.sitePath, '.wp-content-copy.partial', 'plugins' ), {
				recursive: true,
			} );

			expect( repairWpContent( session, CONTENT_DIR ) ).toBe( false );
			expect( sitePlugins() ).toEqual( [ 'mine' ] );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
			expect( fs.existsSync( rawWpContent ) ).toBe( false );
		} );

		it( 'deletes a complete copy that never replaced the site’s wp-content', () => {
			expect( cloneSiteWpContent( session, CONTENT_DIR ) ).toBe( true );

			expect( repairWpContent( session, CONTENT_DIR ) ).toBe( false );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
			expect( fs.existsSync( rawWpContent ) ).toBe( false );
		} );

		it( 'puts the copy in place when the hand-in stopped between its renames', () => {
			expect( cloneSiteWpContent( session, CONTENT_DIR ) ).toBe( true );
			fs.mkdirSync( path.dirname( rawWpContent ), { recursive: true } );
			fs.renameSync( siteWpContent, rawWpContent );

			expect( repairWpContent( session, CONTENT_DIR ) ).toBe( true );
			expect( sitePlugins() ).toEqual( [ 'mine' ] );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
			// Reprint keeps the original.
			expect( fs.existsSync( path.join( rawWpContent, 'plugins', 'mine' ) ) ).toBe( true );
		} );

		it( 'returns Reprint’s wp-content to raw/ when the hand-back stopped before replacing', () => {
			createRawWpContent();
			expect( takeWpContentFromReprint( session, CONTENT_DIR ) ).toBe( true );

			expect( repairWpContent( session, CONTENT_DIR ) ).toBe( false );
			expect( sitePlugins() ).toEqual( [ 'mine' ] );
			expect( fs.existsSync( path.join( rawWpContent, 'plugins', 'pulled' ) ) ).toBe( true );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );

			// The next hand-back still gives the site working links.
			handBack();
			expect( fs.realpathSync( path.join( siteWpContent, 'plugins', 'akismet' ) ) ).toBe(
				managedPlugin
			);
		} );

		it( 'restores the site’s wp-content when the hand-back stopped between its renames', () => {
			createRawWpContent();
			expect( takeWpContentFromReprint( session, CONTENT_DIR ) ).toBe( true );
			fs.renameSync( siteWpContent, path.join( session.sitePath, '.wp-content-outgoing' ) );

			expect( repairWpContent( session, CONTENT_DIR ) ).toBe( true );
			expect( sitePlugins() ).toEqual( [ 'mine' ] );
			expect( fs.existsSync( path.join( rawWpContent, 'plugins', 'pulled' ) ) ).toBe( true );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
		} );

		it( 'removes the previous wp-content when the hand-back finished its renames', () => {
			createRawWpContent();
			expect( takeWpContentFromReprint( session, CONTENT_DIR ) ).toBe( true );
			fs.renameSync( siteWpContent, path.join( session.sitePath, '.wp-content-outgoing' ) );
			fs.renameSync( path.join( session.sitePath, '.wp-content-incoming' ), siteWpContent );

			expect( repairWpContent( session, CONTENT_DIR ) ).toBe( false );
			expect( sitePlugins() ).toEqual( [ 'akismet', 'alias', 'pulled' ] );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
			expect( fs.existsSync( rawWpContent ) ).toBe( false );
		} );

		it( 'drops a copy across filesystems that stopped before Reprint’s was deleted', () => {
			createRawWpContent();
			copyTree( rawWpContent, path.join( session.sitePath, '.wp-content-incoming' ) );

			expect( repairWpContent( session, CONTENT_DIR ) ).toBe( false );
			expect( sitePlugins() ).toEqual( [ 'mine' ] );
			expect( fs.existsSync( path.join( rawWpContent, 'plugins', 'pulled' ) ) ).toBe( true );
			expect( fs.readdirSync( session.sitePath ) ).toEqual( [ 'wp-content' ] );
		} );
	} );
} );
