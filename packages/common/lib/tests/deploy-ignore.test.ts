import fs from 'fs';
import os from 'os';
import path from 'path';
import { createDeployIgnoreFilter } from '@studio/common/lib/deploy-ignore';
import { SYNC_IGNORE_DEFAULTS } from '@studio/common/lib/sync/constants';

function createTempDir(): string {
	return fs.mkdtempSync( path.join( os.tmpdir(), 'deploy-ignore-test-' ) );
}

describe( 'createDeployIgnoreFilter', () => {
	let tempDir: string;

	beforeEach( () => {
		tempDir = createTempDir();
	} );

	afterEach( () => {
		fs.rmSync( tempDir, { recursive: true, force: true } );
	} );

	it( 'should exclude default patterns when no .deployignore exists', async () => {
		const ig = await createDeployIgnoreFilter( tempDir );
		expect( ig.ignores( '.git' ) ).toBe( true );
		expect( ig.ignores( 'node_modules' ) ).toBe( true );
		expect( ig.ignores( '.DS_Store' ) ).toBe( true );
		expect( ig.ignores( 'Thumbs.db' ) ).toBe( true );
	} );

	it( 'should not exclude regular files when no .deployignore exists', async () => {
		const ig = await createDeployIgnoreFilter( tempDir );
		expect( ig.ignores( 'wp-content/plugins/my-plugin/index.php' ) ).toBe( false );
		expect( ig.ignores( 'wp-config.php' ) ).toBe( false );
	} );

	it( 'should apply patterns from .deployignore file', async () => {
		fs.writeFileSync( path.join( tempDir, '.deployignore' ), 'vendor\n*.log\n' );
		const ig = await createDeployIgnoreFilter( tempDir );
		expect( ig.ignores( 'vendor' ) ).toBe( true );
		expect( ig.ignores( 'wp-content/plugins/my-plugin/vendor' ) ).toBe( true );
		expect( ig.ignores( 'error.log' ) ).toBe( true );
		expect( ig.ignores( 'wp-content/debug.log' ) ).toBe( true );
	} );

	it( 'should still apply defaults when .deployignore exists', async () => {
		fs.writeFileSync( path.join( tempDir, '.deployignore' ), 'vendor\n' );
		const ig = await createDeployIgnoreFilter( tempDir );
		expect( ig.ignores( '.git' ) ).toBe( true );
		expect( ig.ignores( 'node_modules' ) ).toBe( true );
	} );

	it( 'should support negation patterns', async () => {
		fs.writeFileSync( path.join( tempDir, '.deployignore' ), '*.log\n!important.log\n' );
		const ig = await createDeployIgnoreFilter( tempDir );
		expect( ig.ignores( 'error.log' ) ).toBe( true );
		expect( ig.ignores( 'important.log' ) ).toBe( false );
	} );

	it( 'should ignore comments and blank lines', async () => {
		fs.writeFileSync(
			path.join( tempDir, '.deployignore' ),
			'# This is a comment\n\nvendor\n\n# Another comment\n'
		);
		const ig = await createDeployIgnoreFilter( tempDir );
		expect( ig.ignores( 'vendor' ) ).toBe( true );
		expect( ig.ignores( '# This is a comment' ) ).toBe( false );
	} );

	it( 'should support glob patterns', async () => {
		fs.writeFileSync( path.join( tempDir, '.deployignore' ), 'uploads/2024/**\n' );
		const ig = await createDeployIgnoreFilter( tempDir );
		expect( ig.ignores( 'uploads/2024/photo.jpg' ) ).toBe( true );
		expect( ig.ignores( 'uploads/2025/photo.jpg' ) ).toBe( false );
	} );

	it( 'should apply provided base patterns instead of built-in defaults', async () => {
		const ig = await createDeployIgnoreFilter( tempDir, [ 'cache', 'database' ] );
		expect( ig.ignores( 'cache' ) ).toBe( true );
		expect( ig.ignores( 'database' ) ).toBe( true );
		expect( ig.ignores( '.git' ) ).toBe( false );
	} );

	it( 'should allow .deployignore to override provided base patterns via negation', async () => {
		fs.writeFileSync( path.join( tempDir, '.deployignore' ), '!cache\n' );
		const ig = await createDeployIgnoreFilter( tempDir, [ 'cache', 'database' ] );
		expect( ig.ignores( 'cache' ) ).toBe( false );
		expect( ig.ignores( 'database' ) ).toBe( true );
	} );

	it( 'should handle empty .deployignore file', async () => {
		fs.writeFileSync( path.join( tempDir, '.deployignore' ), '' );
		const ig = await createDeployIgnoreFilter( tempDir );
		expect( ig.ignores( '.git' ) ).toBe( true );
		expect( ig.ignores( 'wp-content/index.php' ) ).toBe( false );
	} );

	it( 'should only exclude the wp-content cache directory with sync defaults', async () => {
		const ig = await createDeployIgnoreFilter( tempDir, SYNC_IGNORE_DEFAULTS );
		expect( ig.ignores( 'wp-content/cache' ) ).toBe( true );
		expect( ig.ignores( 'wp-content/cache/page.html' ) ).toBe( true );
		expect(
			ig.ignores(
				'wp-content/plugins/elementor/modules/interactions/cache/interactions-postmeta.php'
			)
		).toBe( false );
		expect( ig.ignores( 'wp-content/plugins/foo/vendor/symfony/cache/Adapter.php' ) ).toBe( false );
	} );

	it( 'should exclude Jetpack’s firewall folder with sync defaults', async () => {
		const ig = await createDeployIgnoreFilter( tempDir, SYNC_IGNORE_DEFAULTS );
		expect( ig.ignores( 'wp-content/jetpack-waf/bootstrap.php' ) ).toBe( true );
		expect( ig.ignores( 'wp-content/plugins/jetpack/jetpack-waf/index.php' ) ).toBe( false );
	} );

	it( 'should only exclude the SQLite database and drop-in from wp-content with sync defaults', async () => {
		const ig = await createDeployIgnoreFilter( tempDir, SYNC_IGNORE_DEFAULTS );
		expect( ig.ignores( 'wp-content/database/.ht.sqlite' ) ).toBe( true );
		expect( ig.ignores( 'wp-content/db.php' ) ).toBe( true );
		expect(
			ig.ignores( 'wp-content/plugins/woocommerce/src/Database/Migrations/MigrationHelper.php' )
		).toBe( false );
		expect( ig.ignores( 'wp-content/plugins/foo/db.php' ) ).toBe( false );
	} );

	describe( 'nested .deployignore files', () => {
		const plugin = 'wp-content/plugins/my-plugin';

		function writeDeployIgnore( directory: string, content: string ) {
			fs.mkdirSync( path.join( tempDir, directory ), { recursive: true } );
			fs.writeFileSync( path.join( tempDir, directory, '.deployignore' ), content );
		}

		it( 'should apply patterns relative to the folder of the file', async () => {
			writeDeployIgnore( plugin, '/docs\n*.md\n' );
			const ig = await createDeployIgnoreFilter( tempDir );
			expect( ig.ignores( `${ plugin }/docs/guide.html` ) ).toBe( true );
			expect( ig.ignores( `${ plugin }/includes/docs/guide.html` ) ).toBe( false );
			expect( ig.ignores( `${ plugin }/includes/readme.md` ) ).toBe( true );
			expect( ig.ignores( 'wp-content/plugins/other-plugin/readme.md' ) ).toBe( false );
		} );

		it( 'should let a nested file override the files above it', async () => {
			fs.writeFileSync( path.join( tempDir, '.deployignore' ), '*.map\n' );
			writeDeployIgnore( plugin, '!build/*.map\n' );
			const ig = await createDeployIgnoreFilter( tempDir );
			expect( ig.ignores( `${ plugin }/build/index.js.map` ) ).toBe( false );
			expect( ig.ignores( `${ plugin }/index.js.map` ) ).toBe( true );
		} );

		it( 'should not include anything again below a folder a file above excludes', async () => {
			fs.writeFileSync( path.join( tempDir, '.deployignore' ), `${ plugin }/vendor\n` );
			writeDeployIgnore( plugin, '!vendor/lib.php\n' );
			const ig = await createDeployIgnoreFilter( tempDir );
			expect( ig.ignores( `${ plugin }/vendor/lib.php` ) ).toBe( true );
		} );
	} );
} );
