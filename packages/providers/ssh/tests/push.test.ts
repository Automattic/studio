import { execFileSync, spawnSync } from 'node:child_process';
import {
	chmodSync,
	createReadStream,
	existsSync,
	mkdirSync,
	readdirSync,
	lstatSync,
	readFileSync,
	renameSync,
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
const php = spawnSync( 'sh', [ '-c', 'command -v php' ], { encoding: 'utf8' } ).stdout.trim();
// The check before a push runs for real where this computer has PHP.
const RUN_PHP = php
	? `exec ${ php } -r "$3"`
	: `echo '${ JSON.stringify( { blocked: [], blockedCount: 0, needed: 0, free: null } ) }'`;
const FAKE_WP = `#!/bin/sh
case "$1 $2" in
	'eval --skip-wordpress') ${ RUN_PHP } ;;
	'eval '*'RENAME TABLE'*)
		[ -z "$FAKE_SWAP_KILLED" ] || kill -9 $PPID
		[ -z "$FAKE_SWAP_FAILS" ] || { echo 'Error: swap failed' >&2; exit 1; } ;;
	'db prefix') echo acme_ ;;
	'db tables') echo acme_options,acme_posts,acme_users ;;
	'db export') echo dump > "$3" ;;
	'db import') cat >> "$HOME/imported.sql" ;;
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
			'manifest',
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

		const scripts = readFileSync( path.join( server.dir, 'args.scripts' ), 'utf8' );
		expect( scripts ).toContain( "'admin_email'" );
		expect( scripts ).toContain( "'new_admin_email'" );
		expect( scripts ).toContain( "'jetpack_active_modules'" );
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

	it( 'keeps the backup restorable when the server kills the push while the site changes', async () => {
		vi.stubEnv( 'FAKE_SWAP_KILLED', '1' );
		const local = path.join( server.dir, 'local' );
		write( path.join( local, 'sql/wp_options.sql' ), 'INSERT INTO `wp_options` VALUES (1);\n' );
		const archive = path.join( server.dir, 'site.tar.gz' );
		execFileSync( 'tar', [ '-czf', archive, '-C', local, '.' ] );
		const content = path.join( server.dir, 'www/wp-content' );
		mkdirSync( content, { recursive: true } );
		const site = {
			id: `deploy@acme.test:${ server.dir }/www`,
			name: 'Acme',
			url: 'https://acme.test',
			contentDir: content,
		};

		await expect(
			sshSites.push(
				undefined,
				site,
				{
					kind: 'archive',
					file: createReadStream( archive ),
					name: 'site.tar.gz',
					size: statSync( archive ).size,
				},
				{},
				() => {}
			)
		).rejects.toThrow();

		expect( await sshSites.checkpoints!.list( undefined, site ) ).toMatchObject( [
			{ contents: [ 'database' ] },
		] );
	} );

	describe( 'a push that can’t finish', () => {
		// A live site with the plugin `one` and an upload, and a push that replaces both, adds the
		// plugin `two` and has a database.
		function prepare() {
			const content = path.join( server.dir, 'www/wp-content' );
			write( path.join( content, 'plugins/one/live.php' ), 'live' );
			write( path.join( content, 'uploads/a.jpg' ), 'live a' );
			// What a failed push of an earlier version left.
			write( path.join( content, 'plugins/stray.studio-new/stray.php' ), 'stray' );
			const local = path.join( server.dir, 'local' );
			write( path.join( local, 'sql/wp_options.sql' ), 'INSERT INTO `wp_options` VALUES (1);\n' );
			write( path.join( local, 'wp-content/plugins/one/local.php' ), 'local' );
			write( path.join( local, 'wp-content/plugins/two/local.php' ), 'local' );
			write( path.join( local, 'wp-content/uploads/a.jpg' ), 'local a' );
			const push = () => {
				const archive = path.join( server.dir, 'site.tar.gz' );
				execFileSync( 'tar', [ '-czf', archive, '-C', local, '.' ] );
				return sshSites.push(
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
			};
			const pushFolders = () =>
				readdirSync( path.join( server.dir, '.studio-sync' ) ).filter( ( name ) =>
					name.startsWith( 'push-' )
				);
			return { content, local, push, pushFolders };
		}

		it( 'puts the live plugins back when the database can’t be swapped in', async () => {
			vi.stubEnv( 'FAKE_SWAP_FAILS', '1' );
			const { content, push, pushFolders } = prepare();

			await expect( push() ).rejects.toThrow( 'swap failed' );
			expect( readdirSync( path.join( content, 'plugins' ) ).sort() ).toEqual( [
				'one',
				'stray.studio-new',
			] );
			expect( readdirSync( path.join( content, 'plugins/one' ) ) ).toEqual( [ 'live.php' ] );
			expect( pushFolders() ).toEqual( [] );
		} );

		it.skipIf( ! php || process.getuid?.() === 0 )(
			'changes nothing when a plugin or an upload can’t be written, and names them',
			async () => {
				const { content, push, pushFolders } = prepare();
				chmodSync( path.join( content, 'plugins/one' ), 0o555 );
				chmodSync( path.join( content, 'uploads/a.jpg' ), 0o444 );

				const error = await push().catch( ( reason ) => reason );
				chmodSync( path.join( content, 'plugins/one' ), 0o755 );
				expect( error ).toMatchObject( { code: 'ssh_not_writable' } );
				expect( error.message ).toContain( path.join( content, 'plugins/one' ) );
				expect( error.message ).toContain( path.join( content, 'uploads/a.jpg' ) );
				expect( readFileSync( path.join( content, 'uploads/a.jpg' ), 'utf8' ) ).toBe( 'live a' );
				expect( existsSync( path.join( content, 'plugins/two' ) ) ).toBe( false );
				expect( existsSync( path.join( server.dir, 'imported.sql' ) ) ).toBe( false );
				expect( pushFolders() ).toEqual( [] );
			}
		);

		it.skipIf( ! php || process.getuid?.() === 0 )(
			'goes on past read-only files that are the same, must-use plugins the host links in, and linked uploads',
			async () => {
				const { content, local, push } = prepare();
				write( path.join( local, 'wp-content/uploads/same.jpg' ), 'same' );
				write( path.join( content, 'uploads/same.jpg' ), 'same' );
				chmodSync( path.join( content, 'uploads/same.jpg' ), 0o444 );
				renameSync( path.join( content, 'uploads' ), path.join( server.dir, 'shared' ) );
				symlinkSync( path.join( server.dir, 'shared' ), path.join( content, 'uploads' ) );
				const host = path.join( server.dir, 'host' );
				write( path.join( host, 'tools/tools.php' ), 'host' );
				mkdirSync( path.join( content, 'mu-plugins' ) );
				symlinkSync( path.join( host, 'tools' ), path.join( content, 'mu-plugins/tools' ) );
				write( path.join( local, 'wp-content/mu-plugins/tools/tools.php' ), 'local' );

				await push();
				expect( readFileSync( path.join( server.dir, 'shared/a.jpg' ), 'utf8' ) ).toBe( 'local a' );
				expect( readFileSync( path.join( host, 'tools/tools.php' ), 'utf8' ) ).toBe( 'host' );
				expect( readdirSync( path.join( content, 'plugins/one' ) ) ).toEqual( [ 'local.php' ] );
			}
		);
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
