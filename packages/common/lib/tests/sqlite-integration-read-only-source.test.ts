import fs from 'fs';
import os from 'os';
import path from 'path';
import { SqliteIntegrationProvider } from '../sqlite-integration';

// Real file system: a mocked one does not enforce permissions.
class SourceProvider extends SqliteIntegrationProvider {
	constructor( private readonly source: string ) {
		super();
	}
	getSqliteDirname(): string {
		return 'sqlite-database-integration';
	}
	protected getSqlitePluginSourcePath(): string {
		return this.source;
	}
}

const makeTree = ( root: string, mode: number ) => {
	for ( const entry of fs.readdirSync( root, { withFileTypes: true } ) ) {
		const target = path.join( root, entry.name );
		if ( entry.isDirectory() ) makeTree( target, mode );
		fs.chmodSync( target, entry.isDirectory() ? mode | 0o111 : mode );
	}
	fs.chmodSync( root, mode | 0o111 );
};

// Windows has no POSIX directory permissions, and root bypasses them.
const posixUser = process.platform !== 'win32' && process.getuid?.() !== 0;

describe.runIf( posixUser )( 'installSqliteIntegration from a read-only Studio install', () => {
	let root: string;
	afterEach( () => {
		makeTree( root, 0o700 );
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it( 'installs into the same site again', async () => {
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-sqlite-' ) );
		const source = path.join( root, 'install', 'sqlite-database-integration' );
		fs.mkdirSync( path.join( source, 'wp-includes' ), { recursive: true } );
		fs.writeFileSync(
			path.join( source, 'db.copy' ),
			"<?php\n// '{SQLITE_IMPLEMENTATION_FOLDER_PATH}'\n"
		);
		fs.writeFileSync( path.join( source, 'load.php' ), '<?php\n/**\n * Version: 2.2.0\n */\n' );
		fs.writeFileSync( path.join( source, 'wp-includes', 'db.php' ), '<?php\n' );
		makeTree( path.join( root, 'install' ), 0o444 );
		const site = path.join( root, 'site' );
		fs.mkdirSync( path.join( site, 'wp-content' ), { recursive: true } );
		const provider = new SourceProvider( source );

		await provider.installSqliteIntegration( site );
		await provider.installSqliteIntegration( site );

		expect(
			fs.readFileSync(
				path.join( site, 'wp-content', 'mu-plugins', 'sqlite-database-integration', 'load.php' ),
				'utf8'
			)
		).toContain( 'Version: 2.2.0' );
	} );
} );
