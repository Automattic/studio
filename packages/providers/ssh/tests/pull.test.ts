import { execFileSync } from 'node:child_process';
import {
	createWriteStream,
	existsSync,
	mkdirSync,
	readdirSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { sshSites } from '../sites';
import { useFakeServer } from './fake-ssh';

// WP-CLI on a server whose database is the one FAKE_DB_ENGINE names, MySQL by default.
const FAKE_WP = `#!/bin/sh
case "$1 $2" in
	'db tables') echo acme_options,acme_posts ;;
	'db export') echo dump > "$3"; echo "$4" > "$HOME/export-tables" ;;
	'eval '*studio-engine:*) echo "studio-engine:\${FAKE_DB_ENGINE:-mysql}" ;;
	'eval '*STUDIO_TABLES*) echo php-dump > "$STUDIO_FILE" ;;
esac
`;

describe.skipIf( process.platform === 'win32' )( 'pulling over SSH', () => {
	const server = useFakeServer( FAKE_WP );

	it( 'refuses a multisite pull without running SSH commands', async () => {
		await expect(
			sshSites.pullArchive!(
				undefined,
				{
					id: `deploy@acme.test:${ server.dir }/www`,
					name: 'Acme',
					url: 'https://acme.test',
					contentDir: path.join( server.dir, 'www/wp-content' ),
					multisite: true,
				},
				{ optionsToSync: [ 'all' ] },
				new WritableStream< Uint8Array >(),
				() => {}
			)
		).rejects.toMatchObject( { code: 'ssh_multisite' } );
		expect( existsSync( path.join( server.dir, 'args.log' ) ) ).toBe( false );
	} );

	async function pull( optionsToSync: ( 'all' | 'plugins' )[] ) {
		const root = path.join( server.dir, 'www' );
		const content = path.join( root, 'app' );
		for ( const file of [
			'plugins/akismet/akismet.php',
			'plugins/.htaccess',
			'uploads/a.jpg',
			'cache/page.html',
			'jetpack-temp/jp-helper-a1.php',
			'jetpack-waf/bootstrap.php',
			'object-cache.php',
		] ) {
			mkdirSync( path.dirname( path.join( content, file ) ), { recursive: true } );
			writeFileSync( path.join( content, file ), file );
		}
		// A plugin the host manages, linked from a folder of its own.
		mkdirSync( path.join( server.dir, 'managed/jetpack' ), { recursive: true } );
		writeFileSync( path.join( server.dir, 'managed/jetpack/jetpack.php' ), 'jetpack' );
		symlinkSync(
			path.join( server.dir, 'managed/jetpack' ),
			path.join( content, 'plugins/jetpack' )
		);
		const archive = path.join( server.dir, 'pull.tar' );
		const percents: number[] = [];
		await sshSites.pullArchive!(
			undefined,
			{
				id: `deploy@acme.test:${ root }`,
				name: 'Acme',
				url: 'https://acme.test',
				contentDir: content,
			},
			{ optionsToSync },
			Writable.toWeb( createWriteStream( archive ) ),
			( percent ) => percents.push( percent )
		);
		return {
			archive,
			entries: execFileSync( 'tar', [ '-tf', archive ], { encoding: 'utf8' } )
				.split( '\n' )
				.filter( ( entry ) => entry && ! entry.endsWith( '/' ) )
				.sort(),
			percents,
		};
	}

	it( 'sends the database and content in Studio’s layout, with linked plugins and without caches, Jetpack’s server files or drop-ins', async () => {
		const { entries, percents } = await pull( [ 'all' ] );
		expect( entries ).toEqual( [
			'sql/database.sql',
			'wp-content/plugins/.htaccess',
			'wp-content/plugins/akismet/akismet.php',
			'wp-content/plugins/jetpack/jetpack.php',
			'wp-content/uploads/a.jpg',
		] );
		expect( percents.at( -1 ) ).toBeGreaterThan( 0 );
		expect(
			readdirSync( path.join( server.dir, '.studio-sync' ) ).filter( ( name ) =>
				name.startsWith( 'pull-' )
			)
		).toEqual( [] );
	} );

	it( 'exports a MySQL database with WP-CLI', async () => {
		const { archive } = await pull( [ 'all' ] );
		expect(
			execFileSync( 'tar', [ '-xOf', archive, 'sql/database.sql' ], { encoding: 'utf8' } )
		).toBe( 'dump\n' );
	} );

	it( 'exports a MySQL database that a leftover SQLite drop-in marks without WP-CLI’s db command', async () => {
		vi.stubEnv( 'FAKE_DB_ENGINE', 'mysql-marked' );
		const { archive } = await pull( [ 'all' ] );
		expect(
			execFileSync( 'tar', [ '-xOf', archive, 'sql/database.sql' ], { encoding: 'utf8' } )
		).toBe( 'php-dump\n' );
	} );

	it( 'sends only what was picked', async () => {
		const { entries } = await pull( [ 'plugins' ] );
		expect( entries ).toEqual( [
			'wp-content/plugins/.htaccess',
			'wp-content/plugins/akismet/akismet.php',
			'wp-content/plugins/jetpack/jetpack.php',
		] );
	} );
} );
