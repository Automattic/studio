import { execFileSync } from 'node:child_process';
import {
	createReadStream,
	existsSync,
	mkdirSync,
	readdirSync,
	lstatSync,
	readFileSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { sshSites } from '../sites';
import { useFakeServer } from './fake-ssh';
import type { PushStatus } from '../../types';

// WP-CLI on a server whose tables are prefixed `acme_`, and whose database is the one FAKE_DB_ENGINE
// names, MySQL by default.
const FAKE_WP = `#!/bin/sh
case "$1 $2" in
	'db prefix') echo acme_ ;;
	'db tables') echo acme_options,acme_posts,acme_users ;;
	'db export') echo dump > "$3" ;;
	'db import') cat >> "$HOME/imported.sql" ;;
	'eval '*studio_old_*) echo swapped >> "$HOME/swaps.log" ;;
	'eval '*"'activated' =>"*) echo 'Warning: noise'; echo "$FAKE_REPORT"; exit "\${FAKE_REPORT_EXIT:-0}" ;;
	'eval '*studio-engine:*) echo "studio-engine:\${FAKE_DB_ENGINE:-mysql}" ;;
	'eval '*STUDIO_TABLES*) echo php-dump > "$STUDIO_FILE" ;;
	'eval '*php://stdin*) cat >> "$HOME/php-imported.sql" ;;
esac
`;

function write( file: string, content: string ) {
	mkdirSync( path.dirname( file ), { recursive: true } );
	writeFileSync( file, content );
}

describe.skipIf( process.platform === 'win32' )( 'pushing over SSH', () => {
	const server = useFakeServer( FAKE_WP );

	it( 'refuses a multisite push without running SSH commands', async () => {
		await expect(
			sshSites.push(
				undefined,
				{
					id: `deploy@acme.test:${ server.dir }/www`,
					name: 'Acme',
					contentDir: path.join( server.dir, 'www/wp-content' ),
					multisite: true,
				},
				{ kind: 'archive', file: Readable.from( [] ), name: 'site.tar.gz', size: 0 },
				{},
				() => {}
			)
		).rejects.toMatchObject( { code: 'ssh_multisite' } );
		expect( existsSync( path.join( server.dir, 'args.log' ) ) ).toBe( false );
	} );

	it( 'backs up, then replaces plugins whole, merges uploads, leaves caching drop-ins and host-linked plugins, and swaps staged tables in', async () => {
		const local = path.join( server.dir, 'local' );
		write( path.join( local, 'wp-config.php' ), 'local config' );
		write( path.join( local, 'sql/wp_options.sql' ), 'INSERT INTO `wp_options` VALUES (1);\n' );
		write(
			path.join( local, 'sql/wp_bp_xprofile_options.sql' ),
			'CREATE TABLE `wp_bp_xprofile_options` (\n  `id` int\n);\n'
		);
		write(
			path.join( local, 'sql/wp_posts.sql' ),
			"INSERT INTO `wp_posts` VALUES ('INSERT INTO `wp_x`');\n"
		);
		write( path.join( local, 'wp-content/plugins/akismet/new.php' ), 'new' );
		write( path.join( local, 'wp-content/plugins/jetpack/local.php' ), 'local' );
		write( path.join( local, 'wp-content/uploads/a.jpg' ), 'new a' );
		write( path.join( local, 'wp-content/object-cache.php' ), 'local cache' );
		const archive = path.join( server.dir, 'site.tar.gz' );
		execFileSync( 'tar', [ '-czf', archive, '-C', local, '.' ] );

		const root = path.join( server.dir, 'www' );
		const content = path.join( root, 'wp-content' );
		write( path.join( content, 'plugins/akismet/old.php' ), 'old' );
		write( path.join( content, 'plugins/hello.php' ), 'remote only' );
		const managed = path.join( server.dir, 'managed/jetpack' );
		write( path.join( managed, 'host.php' ), 'host' );
		symlinkSync( managed, path.join( content, 'plugins/jetpack' ) );
		write( path.join( content, 'uploads/a.jpg' ), 'old a' );
		write( path.join( content, 'uploads/b.jpg' ), 'remote b' );
		write( path.join( content, 'db.php' ), '<?php // Query Monitor' );

		const phases: PushStatus[ 'phase' ][] = [];
		await sshSites.push(
			undefined,
			{ id: `deploy@acme.test:${ root }`, name: 'Acme', contentDir: content },
			{
				kind: 'archive',
				file: createReadStream( archive ),
				name: 'site.tar.gz',
				size: statSync( archive ).size,
			},
			{},
			( { phase } ) => phases.at( -1 ) !== phase && phases.push( phase )
		);

		expect( phases ).toEqual( [
			'uploading',
			'creatingRemoteBackup',
			'applyingChanges',
			'finishing',
		] );
		expect( readdirSync( path.join( content, 'plugins/akismet' ) ) ).toEqual( [ 'new.php' ] );
		expect( existsSync( path.join( content, 'plugins/hello.php' ) ) ).toBe( true );
		expect( lstatSync( path.join( content, 'plugins/jetpack' ) ).isSymbolicLink() ).toBe( true );
		expect( readdirSync( managed ) ).toEqual( [ 'host.php' ] );
		expect( readFileSync( path.join( content, 'uploads/a.jpg' ), 'utf8' ) ).toBe( 'new a' );
		expect( existsSync( path.join( content, 'uploads/b.jpg' ) ) ).toBe( true );
		expect( existsSync( path.join( root, 'wp-config.php' ) ) ).toBe( false );
		expect( existsSync( path.join( content, 'object-cache.php' ) ) ).toBe( false );
		expect( readFileSync( path.join( content, 'db.php' ), 'utf8' ) ).toBe(
			'<?php // Query Monitor'
		);

		expect( readFileSync( path.join( server.dir, 'imported.sql' ), 'utf8' ) ).toBe(
			"SET @STUDIO_TIME_ZONE=@@TIME_ZONE, TIME_ZONE='+00:00';\n" +
				'CREATE TABLE `studio_new_bp_xprofile_options` (\n  `id` int\n);\n' +
				'INSERT INTO `studio_new_options` VALUES (1);\n' +
				"INSERT INTO `studio_new_posts` VALUES ('INSERT INTO `wp_x`');\n" +
				'SET TIME_ZONE=@STUDIO_TIME_ZONE;\n'
		);

		const run = readdirSync( path.join( server.dir, '.studio-sync' ) ).find( ( name ) =>
			name.startsWith( 'push-' )
		)!;
		expect( readdirSync( path.join( server.dir, '.studio-sync', run ) ).sort() ).toEqual( [
			'backup.sql.gz',
			'old',
		] );
		expect(
			readdirSync( path.join( server.dir, '.studio-sync', run, 'old/plugins/akismet' ) )
		).toEqual( [ 'old.php' ] );

		// Windows starts no program whose command line is longer.
		for ( const call of readFileSync( path.join( server.dir, 'args.log' ), 'utf8' ).split(
			'\n'
		) ) {
			expect( call.length ).toBeLessThan( 32_767 );
		}
	} );

	it.each( [
		{
			title: 'resolves with what changed on the site',
			report:
				'{"options":[{"name":"blogname","before":"Old","after":"New"}],"plugins":{"activated":[],"deactivated":[]},"content":[]}',
			exit: '0',
			changes: {
				options: [ { name: 'blogname', before: 'Old', after: 'New' } ],
				plugins: { activated: [], deactivated: [] },
				content: [],
			},
		},
		{
			title: 'still pushes when the server can’t say what changed',
			report: '',
			exit: '1',
			changes: undefined,
		},
	] )( '$title', async ( { report, exit, changes } ) => {
		vi.stubEnv( 'FAKE_REPORT', report );
		vi.stubEnv( 'FAKE_REPORT_EXIT', exit );
		const local = path.join( server.dir, 'local' );
		write( path.join( local, 'sql/wp_options.sql' ), 'INSERT INTO `wp_options` VALUES (1);\n' );
		const archive = path.join( server.dir, 'site.tar.gz' );
		execFileSync( 'tar', [ '-czf', archive, '-C', local, '.' ] );
		const content = path.join( server.dir, 'www/wp-content' );
		mkdirSync( content, { recursive: true } );

		const result = await sshSites.push(
			undefined,
			{ id: `deploy@acme.test:${ server.dir }/www`, name: 'Acme', contentDir: content },
			{
				kind: 'archive',
				file: createReadStream( archive ),
				name: 'site.tar.gz',
				size: statSync( archive ).size,
			},
			{},
			() => {}
		);

		expect( result?.changes ).toEqual( changes );
		expect( existsSync( path.join( server.dir, 'swaps.log' ) ) ).toBe( true );
	} );

	it( 'goes around WP-CLI’s db commands on a MySQL site that a leftover SQLite drop-in marks, and moves the drop-in to the backup', async () => {
		vi.stubEnv( 'FAKE_DB_ENGINE', 'mysql-marked' );
		const local = path.join( server.dir, 'local' );
		write( path.join( local, 'sql/wp_options.sql' ), 'INSERT INTO `wp_options` VALUES (1);\n' );
		const archive = path.join( server.dir, 'site.tar.gz' );
		execFileSync( 'tar', [ '-czf', archive, '-C', local, '.' ] );
		const root = path.join( server.dir, 'www' );
		const content = path.join( root, 'wp-content' );
		const dropin =
			"<?php\n/**\n * This file is auto-generated and copied from the sqlite plugin.\n */\ndefine( 'SQLITE_DB_DROPIN_VERSION', '1.8.0' );\n";
		write( path.join( content, 'db.php' ), dropin );

		await sshSites.push(
			undefined,
			{ id: `deploy@acme.test:${ root }`, name: 'Acme', contentDir: content },
			{
				kind: 'archive',
				file: createReadStream( archive ),
				name: 'site.tar.gz',
				size: statSync( archive ).size,
			},
			{},
			() => {}
		);

		expect( existsSync( path.join( server.dir, 'imported.sql' ) ) ).toBe( false );
		expect( readFileSync( path.join( server.dir, 'php-imported.sql' ), 'utf8' ) ).toBe(
			"SET @STUDIO_TIME_ZONE=@@TIME_ZONE, TIME_ZONE='+00:00';\n" +
				'INSERT INTO `studio_new_options` VALUES (1);\n' +
				'SET TIME_ZONE=@STUDIO_TIME_ZONE;\n'
		);
		const run = readdirSync( path.join( server.dir, '.studio-sync' ) ).find( ( name ) =>
			name.startsWith( 'push-' )
		)!;
		expect(
			gunzipSync(
				readFileSync( path.join( server.dir, '.studio-sync', run, 'backup.sql.gz' ) )
			).toString()
		).toBe( 'php-dump\n' );
		expect( existsSync( path.join( content, 'db.php' ) ) ).toBe( false );
		expect(
			readFileSync( path.join( server.dir, '.studio-sync', run, 'old/db.php' ), 'utf8' )
		).toBe( dropin );
	} );

	it( 'pushes through an SSH gateway that runs one session per connection', async () => {
		vi.stubEnv( 'FAKE_SSH_ONE_SESSION', '1' );
		const local = path.join( server.dir, 'local' );
		write( path.join( local, 'sql/wp_options.sql' ), 'INSERT INTO `wp_options` VALUES (1);\n' );
		write( path.join( local, 'wp-content/uploads/a.jpg' ), 'new a' );
		const archive = path.join( server.dir, 'site.tar.gz' );
		execFileSync( 'tar', [ '-czf', archive, '-C', local, '.' ] );
		const content = path.join( server.dir, 'www/wp-content' );
		mkdirSync( content, { recursive: true } );

		await sshSites.push(
			undefined,
			{ id: `deploy@acme.test:${ server.dir }/www`, name: 'Acme', contentDir: content },
			{
				kind: 'archive',
				file: createReadStream( archive ),
				name: 'site.tar.gz',
				size: statSync( archive ).size,
			},
			{},
			() => {}
		);

		expect( readFileSync( path.join( content, 'uploads/a.jpg' ), 'utf8' ) ).toBe( 'new a' );
		expect( readFileSync( path.join( server.dir, 'imported.sql' ), 'utf8' ) ).toBe(
			"SET @STUDIO_TIME_ZONE=@@TIME_ZONE, TIME_ZONE='+00:00';\n" +
				'INSERT INTO `studio_new_options` VALUES (1);\n' +
				'SET TIME_ZONE=@STUDIO_TIME_ZONE;\n'
		);
	} );
} );
