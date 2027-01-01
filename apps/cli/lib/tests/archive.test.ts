import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { STUDIO_LOADER_MU_PLUGIN_FILENAME } from '@studio/common/lib/mu-plugins';
import { ZipArchive } from 'archiver';
import { glob, type IgnoreLike, type Path } from 'glob';
import { vol } from 'memfs';
import { vi } from 'vitest';
import { readActiveThemes } from 'cli/lib/active-themes';
import { archiveSiteContent, cleanup, getArchiveContentSize } from 'cli/lib/archive';

vi.mock( 'fs' );
vi.mock( 'archiver', () => ( {
	ZipArchive: vi.fn(),
} ) );
vi.mock( 'glob', () => ( {
	glob: vi.fn(),
} ) );
vi.mock( 'cli/lib/active-themes', () => ( {
	readActiveThemes: vi.fn(),
} ) );

describe( 'Archive Module', () => {
	const mockSiteFolder = '/mock/site/folder';
	const mockArchivePath = '/mock/archive.zip';
	const mockWpContentPath = path.join( mockSiteFolder, 'wp-content' );
	const mockWpConfigPath = path.join( mockSiteFolder, 'wp-config.php' );
	const onWpcom = { onWpcom: true };

	let mockArchiver: ReturnType< typeof createMockArchiver >;

	function createMockArchiver() {
		const emitter = new EventEmitter();
		let output: { end: () => void } | undefined;
		return Object.assign( emitter, {
			pipe: vi.fn( ( dest: { end: () => void } ) => {
				output = dest;
				return emitter;
			} ),
			// Reports each entry as written, as the real archiver does once it has read it.
			append: vi.fn( ( source: { destroy: () => void }, data: unknown ) => {
				source.destroy();
				setImmediate( () => emitter.emit( 'entry', data ) );
				return emitter;
			} ),
			// Ending the (real memfs) output stream makes it emit 'close', which is
			// what resolves archiveSiteContent.
			finalize: vi.fn( async () => output?.end() ),
		} );
	}

	// Makes the `glob` of wp-content resolve to the given wp-content-relative file paths, and the
	// deploy-ignore filter's find only the `.deployignore` at the site root.
	function mockGlobResults( relativePaths: string[] ): void {
		vi.mocked(
			glob as unknown as ( pattern: unknown, options: { cwd: string } ) => Promise< string[] >
		).mockImplementation( async ( _pattern, { cwd } ) =>
			cwd === mockWpContentPath
				? relativePaths
				: [ '.deployignore' ].filter( ( file ) => fs.existsSync( path.join( cwd, file ) ) )
		);
	}

	// The source path, name and store flag of each entry appended to the archive.
	function archivedEntries(): { path: unknown; name: unknown; store: unknown }[] {
		return mockArchiver.append.mock.calls.map( ( [ source, data ] ) => ( {
			path: ( source as unknown as { path: unknown } ).path,
			name: ( data as { name: unknown } ).name,
			store: ( data as { store: unknown } ).store,
		} ) );
	}

	function archivedNames(): unknown[] {
		return mockArchiver.append.mock.calls.map( ( call ) => ( call[ 1 ] as { name: string } ).name );
	}

	beforeEach( () => {
		vol.reset();
		// Parent directory for the archive's output write stream.
		vol.mkdirSync( '/mock', { recursive: true } );
		mockArchiver = createMockArchiver();
		// `new ZipArchive()` must return our mock; a regular function is
		// constructable (an arrow function is not), so use one here.
		vi.mocked( ZipArchive ).mockImplementation( function (): ZipArchive {
			return mockArchiver as unknown as ZipArchive;
		} );
		// Default to an empty wp-content; individual tests override as needed.
		mockGlobResults( [] );
		vi.mocked( readActiveThemes ).mockResolvedValue( null );
	} );

	describe( 'createArchive', () => {
		it( 'should enumerate wp-content following symlinks', async () => {
			await archiveSiteContent( mockSiteFolder, mockArchivePath, onWpcom );

			expect( glob ).toHaveBeenCalledWith(
				'**/*',
				expect.objectContaining( {
					cwd: mockWpContentPath,
					dot: true,
					follow: true,
					nodir: true,
					posix: true,
				} )
			);
		} );

		it( 'should add each globbed wp-content file individually', async () => {
			vol.fromJSON( {
				[ path.join( mockWpContentPath, 'index.php' ) ]: '<?php',
				[ path.join( mockWpContentPath, 'plugins', 'my-plugin.php' ) ]: '<?php',
			} );
			mockGlobResults( [ 'index.php', 'plugins/my-plugin.php' ] );

			await archiveSiteContent( mockSiteFolder, mockArchivePath, onWpcom );

			expect( archivedEntries() ).toContainEqual( {
				path: fs.realpathSync( path.join( mockWpContentPath, 'index.php' ) ),
				name: 'wp-content/index.php',
				store: false,
			} );
			expect( archivedEntries() ).toContainEqual( {
				path: fs.realpathSync( path.join( mockWpContentPath, 'plugins', 'my-plugin.php' ) ),
				name: 'wp-content/plugins/my-plugin.php',
				store: false,
			} );
		} );

		it( 'should store already-compressed files without compressing them again', async () => {
			vol.fromJSON( {
				[ path.join( mockWpContentPath, 'uploads', 'photo.JPG' ) ]: 'jpg',
				[ path.join( mockWpContentPath, 'themes', 'style.css' ) ]: 'css',
			} );
			mockGlobResults( [ 'uploads/photo.JPG', 'themes/style.css' ] );

			await archiveSiteContent( mockSiteFolder, mockArchivePath, onWpcom );

			expect( archivedEntries() ).toContainEqual( {
				path: fs.realpathSync( path.join( mockWpContentPath, 'uploads', 'photo.JPG' ) ),
				name: 'wp-content/uploads/photo.JPG',
				store: true,
			} );
			expect( archivedEntries() ).toContainEqual( {
				path: fs.realpathSync( path.join( mockWpContentPath, 'themes', 'style.css' ) ),
				name: 'wp-content/themes/style.css',
				store: false,
			} );
		} );

		it( 'should skip deploy-ignored entries and the Studio loader mu-plugin', async () => {
			// A real .deployignore in the volume drives the real ignore filter.
			vol.fromJSON( {
				[ path.join( mockSiteFolder, '.deployignore' ) ]: 'debug.log\n',
				[ path.join( mockWpContentPath, 'keep.php' ) ]: '<?php',
				[ path.join( mockWpContentPath, 'debug.log' ) ]: 'log',
				[ path.join( mockWpContentPath, 'mu-plugins', STUDIO_LOADER_MU_PLUGIN_FILENAME ) ]: '<?php',
			} );
			mockGlobResults( [
				'keep.php',
				'debug.log',
				`mu-plugins/${ STUDIO_LOADER_MU_PLUGIN_FILENAME }`,
			] );

			await archiveSiteContent( mockSiteFolder, mockArchivePath, onWpcom );

			expect( archivedNames() ).toContain( 'wp-content/keep.php' );
			expect( archivedNames() ).not.toContain( 'wp-content/debug.log' );
			expect( archivedNames() ).not.toContain(
				`wp-content/mu-plugins/${ STUDIO_LOADER_MU_PLUGIN_FILENAME }`
			);
		} );

		it( 'skips ignored directories while walking, respecting directory exceptions', async () => {
			vol.fromJSON( {
				[ path.join( mockSiteFolder, '.deployignore' ) ]:
					'wp-content/*\n!wp-content/plugins/\n!wp-content/plugins/demo/node_modules/\n',
			} );

			await getArchiveContentSize( mockSiteFolder, onWpcom );

			const ignore = vi.mocked( glob ).mock.calls.at( -1 )?.[ 1 ]?.ignore as IgnoreLike;
			const skip = ( directory: string ) =>
				ignore?.childrenIgnored?.( { relativePosix: () => directory } as Path );
			expect( skip( '' ) ).toBe( false );
			expect( skip( 'plugins' ) ).toBe( false );
			expect( skip( 'plugins/demo/node_modules' ) ).toBe( false );
			expect( skip( 'plugins/other/node_modules' ) ).toBe( true );
			expect( skip( 'uploads' ) ).toBe( true );
		} );

		it( 'should leave out inactive themes, keeping the active theme and its parent', async () => {
			const files = [
				'themes/index.php',
				'themes/child/style.css',
				'themes/parent/style.css',
				'themes/twentytwentyfive/style.css',
			];
			vol.fromJSON(
				Object.fromEntries( files.map( ( file ) => [ path.join( mockWpContentPath, file ), '' ] ) )
			);
			mockGlobResults( files );
			vi.mocked( readActiveThemes ).mockResolvedValue( new Set( [ 'child', 'parent' ] ) );

			await archiveSiteContent( mockSiteFolder, mockArchivePath, onWpcom );

			expect( archivedNames() ).toEqual( [
				'wp-content/themes/index.php',
				'wp-content/themes/child/style.css',
				'wp-content/themes/parent/style.css',
			] );
		} );

		it.each( [
			[ 'a WordPress.com preview leaves out', true, [] ],
			[
				'a Jurassic Ninja preview keeps',
				false,
				[
					'wp-content/mu-plugins/host-managed/host-managed.php',
					'wp-content/plugins/akismet/akismet.php',
					'wp-content/plugins/jetpack/jetpack.php',
				],
			],
		] )(
			"%s WordPress.com's own plugins and the files a pull links from the host's managed tree",
			async ( _, onWpcomPreview, hostFiles ) => {
				// A pull places WordPress.com's `/wordpress` tree in the site folder.
				const managed = path.join( mockSiteFolder, 'wordpress/plugins' );
				vol.fromJSON( {
					[ path.join( managed, 'jetpack/16.5/jetpack.php' ) ]: '<?php',
					[ path.join( managed, 'host-managed/1.0/host-managed.php' ) ]: '<?php',
					[ path.join( mockWpContentPath, 'plugins/akismet/akismet.php' ) ]: '<?php',
					[ path.join( mockWpContentPath, 'plugins/my-plugin/my-plugin.php' ) ]: '<?php',
				} );
				vol.symlinkSync(
					path.join( managed, 'jetpack/16.5' ),
					path.join( mockWpContentPath, 'plugins/jetpack' )
				);
				vol.mkdirSync( path.join( mockWpContentPath, 'mu-plugins' ) );
				vol.symlinkSync(
					path.join( managed, 'host-managed/1.0' ),
					path.join( mockWpContentPath, 'mu-plugins/host-managed' )
				);
				mockGlobResults( [
					'mu-plugins/host-managed/host-managed.php',
					'plugins/akismet/akismet.php',
					'plugins/jetpack/jetpack.php',
					'plugins/my-plugin/my-plugin.php',
				] );

				await archiveSiteContent( mockSiteFolder, mockArchivePath, { onWpcom: onWpcomPreview } );

				expect( archivedNames().sort() ).toEqual( [
					...hostFiles,
					'wp-content/plugins/my-plugin/my-plugin.php',
				] );
			}
		);

		it( 'should size only the files the archive holds', async () => {
			vol.fromJSON( {
				[ path.join( mockWpContentPath, 'plugins/jetpack/jetpack.php' ) ]: 'x'.repeat( 1000 ),
				[ path.join( mockWpContentPath, 'plugins/my-plugin/my-plugin.php' ) ]: 'x'.repeat( 10 ),
			} );
			mockGlobResults( [ 'plugins/jetpack/jetpack.php', 'plugins/my-plugin/my-plugin.php' ] );

			expect( await getArchiveContentSize( mockSiteFolder, onWpcom ) ).toBe( 10 );
		} );

		it( 'should size the remaining files when a listed file is removed before it is measured', async () => {
			vol.fromJSON( {
				[ path.join( mockWpContentPath, 'database/.ht.sqlite' ) ]: 'x'.repeat( 10 ),
				[ path.join( mockWpContentPath, 'database/.ht.sqlite-wal' ) ]: 'x'.repeat( 1000 ),
			} );
			mockGlobResults( [ 'database/.ht.sqlite', 'database/.ht.sqlite-wal' ] );
			// SQLite checkpoints right after the WAL is listed, removing it.
			const realpathSync = fs.realpathSync;
			const realpathSpy = vi.spyOn( fs, 'realpathSync' ).mockImplementation( ( (
				filePath: string
			) => {
				const resolved = realpathSync( filePath );
				if ( path.basename( resolved ) === '.ht.sqlite-wal' ) {
					fs.unlinkSync( resolved );
				}
				return resolved;
			} ) as typeof fs.realpathSync );

			await expect( getArchiveContentSize( mockSiteFolder, onWpcom ) ).resolves.toBe( 10 );
			realpathSpy.mockRestore();
		} );

		it( 'should skip a dangling symlink instead of aborting the archive', async () => {
			vol.fromJSON( {
				[ path.join( mockWpContentPath, 'index.php' ) ]: '<?php',
			} );
			// A broken symlink whose target was never created — mirrors the WP Cloud
			// `advanced-cache.php` drop-in that a reprint pull leaves dangling.
			vol.symlinkSync(
				path.join( mockWpContentPath, 'wordpress/drop-ins/advanced-cache.php' ),
				path.join( mockWpContentPath, 'advanced-cache.php' )
			);
			mockGlobResults( [ 'advanced-cache.php', 'index.php' ] );
			const warnSpy = vi.spyOn( console, 'warn' ).mockImplementation( () => {} );

			// Resolves (does not reject) and archives the good file, skipping the broken link.
			await expect( archiveSiteContent( mockSiteFolder, mockArchivePath, onWpcom ) ).resolves.toBe(
				mockArchiver
			);

			expect( archivedNames() ).toContain( 'wp-content/index.php' );
			expect( archivedNames() ).not.toContain( 'wp-content/advanced-cache.php' );
			expect( warnSpy ).toHaveBeenCalledWith(
				expect.stringContaining( 'wp-content/advanced-cache.php' )
			);
			warnSpy.mockRestore();
		} );

		it( 'should include wp-config.php when it exists', async () => {
			vol.fromJSON( { [ mockWpConfigPath ]: '<?php' } );

			await archiveSiteContent( mockSiteFolder, mockArchivePath, onWpcom );

			expect( archivedEntries() ).toContainEqual( {
				path: mockWpConfigPath,
				name: 'wp-config.php',
				store: false,
			} );
		} );

		it( 'should reject if archiver emits an error', async () => {
			// Don't end the output stream, so the rejection (not 'close') settles it.
			const mockError = new Error( 'Archive error' );
			mockArchiver.finalize.mockImplementation( async () => {
				setTimeout( () => mockArchiver.emit( 'error', mockError ), 0 );
			} );

			await expect(
				archiveSiteContent( mockSiteFolder, mockArchivePath, onWpcom )
			).rejects.toThrow( 'Archive error' );
		} );
	} );

	describe( 'createArchive output errors', () => {
		it( 'should reject if the archive file cannot be written', async () => {
			// The parent folder does not exist, so the output stream emits 'error'.
			await expect(
				archiveSiteContent( mockSiteFolder, '/missing-folder/archive.zip', onWpcom )
			).rejects.toThrow( 'Failed to create archive' );
		} );
	} );

	describe( 'cleanup', () => {
		beforeEach( () => {
			vi.useFakeTimers();
		} );

		it( 'should remove the archive file if it exists', async () => {
			vol.fromJSON( { [ mockArchivePath ]: 'data' } );

			const cleanupPromise = cleanup( mockArchivePath );
			vi.runAllTimers();
			await cleanupPromise;

			expect( vol.existsSync( mockArchivePath ) ).toBe( false );
		} );
	} );
} );
