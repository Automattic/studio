import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import ignore from 'ignore';
import yauzl from 'yauzl';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { DefaultExporter } from '../default-exporter';
import type { ExportOptions } from '../../types';

vi.mock( 'cli/lib/run-wp-cli-command' );

const exporter = new DefaultExporter( {
	site: { id: 'site-1', name: 'Test Site', path: '/Users/me/.cache/node_modules/site' },
	backupFile: '/tmp/backup.zip',
	includes: { wpContent: true, database: false },
	phpVersion: '8.3',
} as ExportOptions );

const p = ( ...parts: string[] ) => path.join( ...parts );

describe( 'DefaultExporter', () => {
	describe( 'isExactPathExcluded', () => {
		it( 'excludes the wp-content cache directory and its contents', () => {
			expect( exporter.isExactPathExcluded( p( 'wp-content', 'cache' ) ) ).toBe( true );
			expect( exporter.isExactPathExcluded( p( 'wp-content', 'cache', 'page.html' ) ) ).toBe(
				true
			);
		} );

		it( 'does not exclude cache directories inside plugins or themes', () => {
			expect(
				exporter.isExactPathExcluded(
					p(
						'wp-content',
						'plugins',
						'elementor',
						'modules',
						'interactions',
						'cache',
						'interactions-postmeta.php'
					)
				)
			).toBe( false );
			expect(
				exporter.isExactPathExcluded(
					p( 'wp-content', 'themes', 'foo', 'vendor', 'symfony', 'cache', 'Adapter.php' )
				)
			).toBe( false );
		} );

		it( 'does not exclude siblings that only share a name prefix', () => {
			expect( exporter.isExactPathExcluded( p( 'wp-content', 'cache-backup', 'a.txt' ) ) ).toBe(
				false
			);
			expect( exporter.isExactPathExcluded( p( 'wp-content', 'database-notes.txt' ) ) ).toBe(
				false
			);
		} );

		it( 'excludes Studio-internal files', () => {
			expect( exporter.isExactPathExcluded( p( 'wp-content', 'db.php' ) ) ).toBe( true );
			expect( exporter.isExactPathExcluded( p( 'wp-content', 'database', '.ht.sqlite' ) ) ).toBe(
				true
			);
		} );
	} );

	describe( 'isPathExcludedByPattern', () => {
		it( 'excludes files inside .git and node_modules directories', () => {
			expect(
				exporter.isPathExcludedByPattern(
					p( 'wp-content', 'plugins', 'foo', 'node_modules', 'x', 'index.js' )
				)
			).toBe( true );
			expect(
				exporter.isPathExcludedByPattern( p( 'wp-content', 'themes', 'bar', '.git', 'HEAD' ) )
			).toBe( true );
		} );

		it( 'does not exclude directories named cache', () => {
			expect(
				exporter.isPathExcludedByPattern(
					p( 'wp-content', 'plugins', 'elementor', 'modules', 'interactions', 'cache', 'a.php' )
				)
			).toBe( false );
		} );

		it( 'does not exclude files that are named like an excluded directory', () => {
			expect(
				exporter.isPathExcludedByPattern( p( 'wp-content', 'plugins', 'foo', 'node_modules' ) )
			).toBe( false );
		} );
	} );

	describe( 'export', () => {
		let sitePath: string;

		beforeEach( () => {
			sitePath = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-default-exporter-' ) );
			fs.mkdirSync( path.join( sitePath, 'wp-content', 'uploads' ), { recursive: true } );
			fs.mkdirSync( path.join( sitePath, 'wp-content', 'plugins', 'p' ), { recursive: true } );
			fs.writeFileSync(
				path.join( sitePath, 'wp-content', 'uploads', 'photo.jpg' ),
				'a'.repeat( 4096 )
			);
			fs.writeFileSync(
				path.join( sitePath, 'wp-content', 'plugins', 'p', 'p.php' ),
				'a'.repeat( 4096 )
			);
			vi.mocked( runWpCliCommand ).mockImplementation(
				async ( _site, args ) =>
					( {
						response: {
							exitCode: Promise.resolve( 0 ),
							stderrText: Promise.resolve( '' ),
							stdoutText: Promise.resolve(
								args[ 0 ] === 'eval' ? '{"plugins":[],"themes":[]}' : '[]'
							),
						},
						[ Symbol.asyncDispose ]: async () => {},
					} ) as unknown as Awaited< ReturnType< typeof runWpCliCommand > >
			);
		} );

		afterEach( () => {
			fs.rmSync( sitePath, { recursive: true, force: true } );
		} );

		async function exportZip( options: Partial< ExportOptions > = {} ) {
			const backupFile = path.join( sitePath, 'backup.zip' );
			await new DefaultExporter( {
				site: { id: 'site-1', name: 'Test Site', path: sitePath },
				backupFile,
				includes: { wpContent: true, database: false },
				phpVersion: '8.3',
				...options,
			} as ExportOptions ).export();

			const zip = await promisify< string, yauzl.Options, yauzl.ZipFile >( yauzl.open )(
				backupFile,
				{
					lazyEntries: false,
				}
			);
			const methods: Record< string, number > = {};
			zip.on(
				'entry',
				( entry: yauzl.Entry ) => ( methods[ entry.fileName ] = entry.compressionMethod )
			);
			await new Promise( ( resolve ) => zip.on( 'end', resolve ) );
			return methods;
		}

		it( 'stores already-compressed files in zip backups and deflates the rest', async () => {
			expect( await exportZip() ).toMatchObject( {
				'wp-content/uploads/photo.jpg': 0,
				'wp-content/plugins/p/p.php': 8,
			} );
		} );

		it( 'skips excluded subtrees before inspecting individual files', async () => {
			const excluded = [
				'wp-content/cache/page.html',
				'wp-content/plugins/p/node_modules/lib/index.js',
				'wp-content/plugins/p/.git/objects/data',
			];
			for ( const name of excluded ) {
				fs.mkdirSync( p( sitePath, path.dirname( name ) ), { recursive: true } );
				fs.writeFileSync( p( sitePath, name ), 'ignored' );
			}
			using checked = vi.spyOn( DefaultExporter.prototype, 'isExactPathExcluded' );
			const entries = await exportZip();
			expect( entries ).toHaveProperty( [ 'wp-content/plugins/p/p.php' ] );
			for ( const name of excluded ) {
				expect( entries ).not.toHaveProperty( [ name ] );
				expect( checked ).not.toHaveBeenCalledWith( path.normalize( name ) );
			}
		} );

		it( 'preserves similarly named files and directories in a filtered selection', async () => {
			const plugin = p( sitePath, 'wp-content', 'plugins', 'p' );
			fs.writeFileSync( p( plugin, 'node_modules' ), 'file' );
			fs.mkdirSync( p( plugin, 'cache' ) );
			fs.writeFileSync( p( plugin, 'cache', 'page.php' ), 'plugin file' );
			fs.mkdirSync( p( plugin, '.GIT' ) );
			fs.writeFileSync( p( plugin, '.GIT', 'keep' ), 'mixed case' );

			const entries = await exportZip( {
				specificSelectionPaths: [ 'plugins/p' ],
				ignoreFilter: ignore().add( 'wp-content/plugins/p/p.php' ),
			} );
			expect( Object.keys( entries ).sort() ).toEqual( [
				'meta.json',
				'wp-content/plugins/p/.GIT/keep',
				'wp-content/plugins/p/cache/page.php',
				'wp-content/plugins/p/node_modules',
			] );
		} );

		it( 'archives wp-config.php unless it is excluded', async () => {
			fs.writeFileSync( path.join( sitePath, 'wp-config.php' ), '<?php\n' );

			expect( await exportZip() ).toHaveProperty( [ 'wp-config.php' ] );

			const entries = await exportZip( { excludeWpConfig: true } );
			expect( entries ).not.toHaveProperty( [ 'wp-config.php' ] );
			expect( entries ).toHaveProperty( [ 'wp-content/uploads/photo.jpg' ] );
		} );
	} );
} );
