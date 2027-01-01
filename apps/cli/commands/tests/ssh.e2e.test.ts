/**
 * @vitest-environment node
 *
 * Real end-to-end tests for SSH sites: the built CLI pulls and pushes a site on a real server, the
 * one `packages/providers/ssh/tests/server/server.sh` sets up on this computer, port 2222. The
 * suite skips itself unless STUDIO_SSH_E2E_KEY names the private key the server accepts. CI runs it
 * once per kind of server (`.buildkite/commands/run-ssh-e2e-tests.sh`). On another computer, run
 * the server in Docker:
 *
 *   ssh-keygen -t ed25519 -N '' -f /tmp/studio-ssh-e2e
 *   docker build -t studio-ssh-e2e-server packages/providers/ssh/tests/server
 *   docker run -d -p 127.0.0.1:2222:2222 -v /tmp/studio-ssh-e2e.pub:/key.pub:ro -e KIND=gateway studio-ssh-e2e-server
 *   STUDIO_SSH_E2E_KEY=/tmp/studio-ssh-e2e npm test -- --project cli --tagsFilter='e2e' ssh.e2e
 */
import { execFile, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { createFauxCore, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { createBrowserAgent, type BrowserAgentTurnConfig } from '@studio/agent/browser';
import { EXPORT_SQL, IMPORT_SQL } from '@studio/providers/mysql-backup';
import { getProviderServices } from '@studio/providers/services';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
	CLI_MAIN,
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	readConfigFile,
	runCli,
	setupCliEnv,
	type CliEnv,
} from '../site/tests/helpers/cli-e2e';

// The browser runtime's model, scripted.
const faux = createFauxCore( { models: [ { id: 'faux', input: [ 'text' ] } ] } );
vi.mock( '@studio/agent/browser/models', () => ( {
	createStreamFn: () => faux.streamSimple,
} ) );

const KEY = process.env.STUDIO_SSH_E2E_KEY;
const REMOTE_SITE = 'ssh:acme:/var/www/html';
const TEST = { tags: [ 'e2e' ], timeout: 300_000 };

describe.skipIf( ! KEY || ! cliE2ePrerequisitesMet() )( 'CLI e2e: SSH sites', () => {
	let env: CliEnv;
	let sitePath: string;

	// An `ssh` that reaches the server as `acme`, with its own key and known hosts.
	beforeAll( () => {
		env = setupCliEnv();
		sitePath = path.join( env.sitesDir, 'acme' );
		const bin = path.join( env.root, 'bin' );
		const config = path.join( env.root, 'ssh_config' );
		const knownHosts = path.join( env.root, 'known_hosts' );
		fs.mkdirSync( bin );
		fs.writeFileSync(
			config,
			`Host acme\n\tHostName 127.0.0.1\n\tPort 2222\n\tUser deploy\n\tIdentityFile ${ KEY }\n\tIdentitiesOnly yes\n\tUserKnownHostsFile ${ knownHosts }\n`
		);
		fs.writeFileSync( knownHosts, execFileSync( 'ssh-keyscan', [ '-p', '2222', '127.0.0.1' ] ) );
		fs.writeFileSync(
			path.join( bin, 'ssh' ),
			`#!/bin/sh\nexec /usr/bin/ssh -F ${ config } "$@"\n`,
			{
				mode: 0o755,
			}
		);
		vi.stubEnv( 'PATH', `${ bin }${ path.delimiter }${ process.env.PATH }` );
		// The WP-CLI the built CLI ships, for the agent's live access, which runs in this process.
		vi.stubEnv(
			'STUDIO_WP_CLI_PHAR',
			path.join( path.dirname( CLI_MAIN ), 'wp-files/wp-cli/wp-cli.phar' )
		);
	} );

	afterAll( async () => {
		await cleanupCliEnv( env );
		vi.unstubAllEnvs();
	}, 60_000 );

	const onServer = ( command: string ) =>
		execFileSync( 'ssh', [ 'acme', command ], { encoding: 'utf8' } );
	const wp = ( ...args: string[] ) => runCli( [ 'wp', '--path', sitePath, ...args ], env );
	const sync = ( command: 'pull' | 'push', options: string, ...flags: string[] ) =>
		runCli(
			[ command, '--path', sitePath, '--remote-site', REMOTE_SITE, '--options', options, ...flags ],
			env
		);

	it( 'pulls the site', TEST, async () => {
		expect(
			await runCli( [ 'site', 'create', '--name', 'Acme', '--path', sitePath, '--no-start' ], env )
		).toMatchObject( { code: 0 } );
		expect( await sync( 'pull', 'all' ) ).toMatchObject( { code: 0 } );
		expect( ( await wp( 'post', 'list', '--field=post_title' ) ).stdout ).toContain(
			'Only on production'
		);
		expect( fs.existsSync( path.join( sitePath, 'wp-content/uploads/prod/kept.txt' ) ) ).toBe(
			true
		);
	} );

	it(
		'pushes a new post with the server’s URL and administrator, keeping its uploads',
		TEST,
		async () => {
			// Studio's local admin isn't a user of the server, whose administrator, boss, is user 1.
			const admin = ( await wp( 'user', 'get', 'admin', '--field=ID' ) ).stdout.trim();
			await wp(
				'post',
				'create',
				'--post_title=From Studio',
				'--post_status=publish',
				`--post_author=${ admin }`
			);
			fs.rmSync( path.join( sitePath, 'wp-content/uploads/prod' ), { recursive: true } );
			expect( await sync( 'push', 'all' ) ).toMatchObject( { code: 0 } );
			expect( onServer( 'acme-posts' ) ).toContain( '"From Studio",1,http://acme.test/' );
			expect( onServer( 'cat /var/www/html/wp-content/uploads/prod/kept.txt' ) ).toBe( 'prod\n' );
		}
	);

	it(
		'stops before it replaces an order and a comment made live since the last sync',
		TEST,
		async () => {
			onServer(
				'acme-wp post create --post_type=shop_order --post_title=LiveOrder --post_status=wc-processing'
			);
			onServer( 'acme-wp comment create --comment_post_ID=1 --comment_content=LiveComment' );
			const orders = () =>
				onServer( 'acme-wp post list --post_type=shop_order --field=post_title' );

			const refused = await sync( 'push', 'all' );
			expect( refused.code ).not.toBe( 0 );
			expect( refused.stdout + refused.stderr ).toContain( '1 new or updated order' );
			expect( refused.stdout + refused.stderr ).toContain( '1 new comment' );
			expect( orders() ).toContain( 'LiveOrder' );

			// Files alone leave the database as it is.
			expect( await sync( 'push', 'themes' ) ).toMatchObject( { code: 0 } );
			expect( orders() ).toContain( 'LiveOrder' );

			expect( await sync( 'push', 'all', '--overwrite-live-changes' ) ).toMatchObject( {
				code: 0,
			} );
			expect( orders() ).not.toContain( 'LiveOrder' );
			expect( await sync( 'push', 'all' ) ).toMatchObject( { code: 0 } );
		}
	);

	it(
		'stops when the live site changes while the push runs, and leaves it as it was',
		TEST,
		async () => {
			const plugin = 'wp-content/plugins/prod-only/prod-only.php';
			const local = path.join( sitePath, plugin );
			const original = fs.readFileSync( local, 'utf8' );
			fs.writeFileSync( local, `${ original }// Edited during` );
			// Waits for the push's upload, then publishes. No quotes, which the gateway server drops.
			const visitor = promisify( execFile )( 'ssh', [
				'acme',
				'until ls $HOME/.studio-sync/push-*/pending ; do sleep 0.1 ; done ; acme-wp post create --post_title=DuringPush --post_status=publish',
			] );
			const stopped = await sync( 'push', 'all' );
			await visitor;
			expect( stopped.code ).not.toBe( 0 );
			expect( stopped.stdout + stopped.stderr ).toContain( 'had 1 content change during the push' );
			expect( onServer( 'acme-posts' ) ).toContain( 'DuringPush' );
			expect( onServer( `cat /var/www/html/${ plugin }` ) ).toBe( original );

			fs.writeFileSync( local, original );
			expect( await sync( 'push', 'all', '--overwrite-live-changes' ) ).toMatchObject( {
				code: 0,
			} );
		}
	);

	it( 'changes nothing on the server when it can’t replace one of the plugins', TEST, async () => {
		const plugin = 'wp-content/plugins/prod-only';
		const live = `/var/www/html/${ plugin }`;
		const local = path.join( sitePath, plugin, 'prod-only.php' );
		const original = fs.readFileSync( local, 'utf8' );
		fs.writeFileSync( local, `${ original }// Edited` );
		await wp( 'post', 'create', '--post_title=Held back', '--post_status=publish' );
		onServer( `chmod 555 ${ live }` );

		const refused = await sync( 'push', 'all' );
		onServer( `chmod 755 ${ live }` );
		expect( refused.code ).not.toBe( 0 );
		expect( refused.stdout + refused.stderr ).toContain( live );
		expect( onServer( 'acme-posts' ) ).not.toContain( 'Held back' );
		expect( onServer( `cat ${ live }/prod-only.php` ) ).toBe( original );

		expect( await sync( 'push', 'all' ) ).toMatchObject( { code: 0 } );
		expect( onServer( 'acme-posts' ) ).toContain( 'Held back' );
		expect( onServer( `cat ${ live }/prod-only.php` ) ).toContain( 'Edited' );
	} );

	it( 'keeps the server’s Coming Soon setting, on or absent', TEST, async () => {
		const onServerNow = () =>
			onServer(
				'acme-wp option list --search=wpcom_public_coming_soon --field=option_value'
			).trim();
		// A site created in Studio has no such option.
		await wp( 'option', 'delete', 'wpcom_public_coming_soon' );
		onServer( 'acme-wp option update wpcom_public_coming_soon 1' );
		expect( await sync( 'push', 'all' ) ).toMatchObject( { code: 0 } );
		expect( onServerNow() ).toBe( '1' );

		// The local copy of a site pulled before its launch still has it on.
		await wp( 'option', 'update', 'wpcom_public_coming_soon', '1' );
		onServer( 'acme-wp option delete wpcom_public_coming_soon' );
		expect( await sync( 'push', 'all' ) ).toMatchObject( { code: 0 } );
		expect( onServerNow() ).toBe( '' );
		await wp( 'option', 'delete', 'wpcom_public_coming_soon' );
	} );

	it(
		'keeps the server’s admin email, including a pending change or its absence',
		TEST,
		async () => {
			const pendingEmail = () =>
				onServer( 'acme-wp option list --search=new_admin_email --field=option_value' ).trim();
			await wp( 'option', 'update', 'admin_email', 'admin@localhost.com' );
			onServer( 'acme-wp option update admin_email boss@acme.test' );
			onServer( 'acme-wp option update new_admin_email pending@acme.test' );
			expect( await sync( 'push', 'sqls' ) ).toMatchObject( { code: 0 } );
			expect( onServer( 'acme-wp option get admin_email' ).trim() ).toBe( 'boss@acme.test' );
			expect( pendingEmail() ).toBe( 'pending@acme.test' );

			// A pending change on the local site must not land on a server that has none.
			await wp( 'option', 'update', 'new_admin_email', 'pending@localhost.com' );
			onServer( 'acme-wp option delete new_admin_email' );
			expect( await sync( 'push', 'sqls' ) ).toMatchObject( { code: 0 } );
			expect( onServer( 'acme-wp option get admin_email' ).trim() ).toBe( 'boss@acme.test' );
			expect( pendingEmail() ).toBe( '' );
			await wp( 'option', 'delete', 'new_admin_email' );
		}
	);

	it( 'keeps the server’s Jetpack active modules', TEST, async () => {
		const modules = () =>
			onServer( 'acme-wp option list --search=jetpack_active_modules --format=json' ).trim();
		// Quotes in the command would be dropped by the gateway server.
		const setModules = ( php: string ) => {
			execFileSync( 'ssh', [ 'acme', 'cat > /tmp/studio-jetpack-modules.php' ], { input: php } );
			onServer( 'acme-wp eval-file /tmp/studio-jetpack-modules.php' );
		};
		setModules( "<?php\nupdate_option( 'jetpack_active_modules', array( 'sso', 'stats' ) );\n" );
		await wp( 'option', 'delete', 'jetpack_active_modules' );
		expect( await sync( 'push', 'sqls' ) ).toMatchObject( { code: 0 } );
		expect( modules() ).toContain( 'sso' );
		expect( modules() ).toContain( 'stats' );

		setModules( "<?php\ndelete_option( 'jetpack_active_modules' );\n" );
		await wp( 'option', 'update', 'jetpack_active_modules', '["sso"]', '--format=json' );
		expect( await sync( 'push', 'sqls' ) ).toMatchObject( { code: 0 } );
		expect( modules() ).toBe( '[]' );
		onServer( 'rm -f /tmp/studio-jetpack-modules.php' );
	} );

	it( 'keeps Jetpack active on a server that has it', TEST, async () => {
		// Plain words, since the gateway server drops quotes.
		const plugins = '/var/www/html/wp-content/plugins';
		onServer( `cp -r ${ plugins }/prod-only ${ plugins }/jetpack` );
		onServer( `mv ${ plugins }/jetpack/prod-only.php ${ plugins }/jetpack/jetpack.php` );
		onServer( 'acme-wp plugin activate jetpack' );
		// Not on this computer, so the pushed database doesn't list it.
		expect( await sync( 'push', 'sqls' ) ).toMatchObject( { code: 0 } );
		expect( onServer( 'acme-wp plugin list --status=active --field=name' ) ).toContain( 'jetpack' );
		onServer( 'acme-wp plugin deactivate jetpack' );
		expect( await sync( 'push', 'sqls' ) ).toMatchObject( { code: 0 } );
		expect( onServer( 'acme-wp plugin list --status=active --field=name' ) ).not.toContain(
			'jetpack'
		);
		onServer( `rm -r ${ plugins }/jetpack` );
	} );

	it( 'gives links the server’s URL, though the local database holds another', TEST, async () => {
		const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === sitePath );
		const local = `http://localhost:${ site?.port }`;
		await wp( 'option', 'update', 'siteurl', 'http://stale.test' );
		await wp(
			'post',
			'create',
			'--post_title=Linked',
			'--post_status=publish',
			`--post_content=<a href="${ local }/about/">About</a>`
		);
		expect( await sync( 'push', 'all' ) ).toMatchObject( { code: 0 } );
		const content = onServer( 'acme-wp post list --title=Linked --field=post_content' );
		expect( content ).toContain( 'http://acme.test/about/' );
		expect( content ).not.toContain( local );
	} );

	it( 'gives links in pushed theme files the server’s URL', TEST, async () => {
		const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === sitePath );
		const local = `http://localhost:${ site?.port }`;
		const header = path.join( sitePath, 'wp-content/themes/acme-theme/parts/header.html' );
		fs.mkdirSync( path.dirname( header ), { recursive: true } );
		fs.writeFileSync( header, `<!-- wp:navigation-link {"url":"${ local }/about/"} /-->\n` );
		expect( await sync( 'push', 'themes' ) ).toMatchObject( { code: 0 } );
		expect( onServer( 'cat /var/www/html/wp-content/themes/acme-theme/parts/header.html' ) ).toBe(
			'<!-- wp:navigation-link {"url":"http://acme.test/about/"} /-->\n'
		);
	} );

	it(
		'pushes only the plugins when asked, leaving the database and other files alone',
		TEST,
		async () => {
			await wp( 'post', 'create', '--post_title=Not pushed', '--post_status=publish' );
			const plugin = path.join( sitePath, 'wp-content/plugins/local-only/local-only.php' );
			fs.mkdirSync( path.dirname( plugin ) );
			fs.writeFileSync( plugin, '<?php // Plugin Name: Local only\n' );
			const unpushed = [
				'uploads/unpushed.txt',
				'mu-plugins/unpushed.php',
				'themes/unpushed/style.css',
			];
			for ( const file of unpushed ) {
				const local = path.join( sitePath, 'wp-content', file );
				fs.mkdirSync( path.dirname( local ), { recursive: true } );
				fs.writeFileSync( local, '' );
			}
			expect( await sync( 'push', 'plugins' ) ).toMatchObject( { code: 0 } );
			expect( onServer( 'find /var/www/html/wp-content -name "unpushed*"' ) ).toBe( '' );
			for ( const file of unpushed ) {
				fs.rmSync( path.join( sitePath, 'wp-content', file ) );
			}
			expect( onServer( 'ls /var/www/html/wp-content/plugins' ) ).toContain( 'local-only' );
			expect( onServer( 'acme-posts' ) ).not.toContain( 'Not pushed' );
		}
	);

	it(
		'pushes to a MySQL site that a leftover SQLite drop-in marks, and moves the drop-in to the backup',
		TEST,
		async () => {
			// Studio's own drop-in, whose SQLite driver isn't on the server, so WordPress stays on MySQL.
			execFileSync( 'ssh', [ 'acme', 'cat > /var/www/html/wp-content/db.php' ], {
				input: fs.readFileSync( path.join( sitePath, 'wp-content/db.php' ) ),
			} );
			await wp( 'post', 'create', '--post_title=Past the drop-in', '--post_status=publish' );
			expect( await sync( 'push', 'all' ) ).toMatchObject( { code: 0 } );
			expect( onServer( 'acme-posts' ) ).toContain( 'Past the drop-in' );
			expect( onServer( 'test -e /var/www/html/wp-content/db.php || echo gone' ) ).toBe( 'gone\n' );
			expect( onServer( 'ls -d $HOME/.studio-sync/push-*/old/db.php' ) ).toContain( '/old/db.php' );
		}
	);

	it( 'preserves timestamps across time zones with the PHP backup fallback', TEST, async () => {
		const script = `global $wpdb;
$wpdb->query( "SET time_zone='-05:00'" );
$wpdb->query( 'CREATE TEMPORARY TABLE studio_events (created_at TIMESTAMP, local_time DATETIME)' );
$wpdb->query( "INSERT INTO studio_events VALUES ('2025-01-02 07:00:00', '2025-01-02 07:00:00')" );
$backup = tempnam( sys_get_temp_dir(), 'studio-' );
putenv( "STUDIO_FILE=$backup" );
putenv( 'STUDIO_TABLES=studio_events' );
${ EXPORT_SQL }
echo $wpdb->get_var( 'SELECT @@time_zone' ), PHP_EOL;
$wpdb->query( 'DROP TEMPORARY TABLE studio_events' );
$wpdb->query( "SET time_zone='+05:30'" );
${ IMPORT_SQL }
unlink( $backup );
echo $wpdb->get_var( 'SELECT @@time_zone' ), PHP_EOL;
echo $wpdb->get_var( "SELECT CONCAT(created_at, ' ', local_time) FROM studio_events" );`;
		const result = await runCli( [ 'wp', '--remote-site', REMOTE_SITE, 'eval', script ], env );
		expect( result.code ).toBe( 0 );
		expect( result.stdout.trim() ).toBe(
			'-05:00\n+05:30\n2025-01-02 17:30:00 2025-01-02 07:00:00'
		);
	} );

	it( 'runs WP-CLI on the connected server, named by its address or URL', TEST, async () => {
		const remoteWp = ( site: string, ...args: string[] ) =>
			runCli( [ 'wp', '--remote-site', site, ...args ], env );
		expect( await remoteWp( REMOTE_SITE, 'option', 'get', 'home' ) ).toMatchObject( {
			code: 0,
			stdout: 'http://acme.test\n',
		} );
		await remoteWp( 'ssh:acme.test', 'post', 'create', '--post_title=Remote WP-CLI' );
		expect( onServer( 'acme-posts' ) ).toContain( 'Remote WP-CLI' );
		const missing = await remoteWp( 'ssh:acme.test', 'option', 'get', 'missing' );
		expect( missing.code ).toBe( 1 );
		expect( missing.stderr ).toContain( "Could not get 'missing' option" );
	} );

	it( 'lets the agent change the live site with WP-CLI and its files', TEST, async () => {
		const live = ( await getProviderServices( 'ssh' ).sites!.openLive!( undefined, {
			id: 'acme:/var/www/html',
			name: 'Acme',
			url: 'http://acme.test',
			contentDir: '/var/www/html/wp-content',
		} ) )!;
		try {
			const style = '/var/www/html/wp-content/themes/acme-theme/style.css';
			const css = `/* It's "Acme" — é 日本 $HOME \\n */\nbody { color: red; }\n`;
			await live.files.write( style, css );
			expect( onServer( `cat ${ style }` ) ).toBe( css );
			expect( new TextDecoder().decode( await live.files.read( style, true ) ) ).toBe( css );
			await expect( live.files.read( `${ style }.missing` ) ).rejects.toThrow( 'ENOENT' );
			expect(
				await live.files.grep( { pattern: 'color: red', path: 'wp-content/themes', limit: 10 } )
			).toBe( 'wp-content/themes/acme-theme/style.css:2:body { color: red; }\n' );
			await expect(
				live.files.write( '/var/www/html/wp-config.php', '<?php' )
			).rejects.toMatchObject( {
				code: 'ssh_live_core',
			} );

			const draft = `${ live.drafts }/post.html`;
			await live.files.write(
				draft,
				'<!-- wp:paragraph -->\n<p>It’s "live"</p>\n<!-- /wp:paragraph -->'
			);
			expect(
				await live.wpCli( [
					'post',
					'create',
					draft,
					'--post_title=Live edit',
					'--post_status=publish',
				] )
			).toMatchObject( { exitCode: 0 } );
			expect( onServer( 'acme-posts' ) ).toContain( 'Live edit' );
			expect( ( await live.wpCli( [ 'option', 'get', 'home' ] ) ).stdout.trim() ).toBe(
				'http://acme.test'
			);
		} finally {
			await live.close();
		}
	} );

	it( 'runs a turn of the browser runtime on the live site', TEST, async () => {
		const note = 'wp-content/themes/acme-theme/note.css';
		const css = `/* It's "Acme" — é $HOME */\n`;
		faux.setResponses( [
			fauxAssistantMessage(
				[
					fauxToolCall( 'Write', { path: note, content: css } ),
					fauxToolCall( 'wp_cli', { nameOrPath: 'Acme', command: 'option get home' } ),
				],
				{ stopReason: 'toolUse' }
			),
			fauxAssistantMessage( 'Done.' ),
		] );
		const host = {
			sitesRoot: env.sitesDir,
			openLiveSite: () =>
				getProviderServices( 'ssh' ).sites!.openLive!( undefined, {
					id: 'acme:/var/www/html',
					name: 'Acme',
					url: 'http://acme.test',
					contentDir: '/var/www/html/wp-content',
				} ),
		} as unknown as Parameters< typeof createBrowserAgent >[ 0 ][ 'host' ];
		const results: string[] = [];

		const turn = createBrowserAgent( { host } ).runTurn( {
			sessionId: 'chat',
			prompt: 'Leave a note',
			entries: [],
			append: async () => 'entry',
			ai: { model: faux.getModel() } as BrowserAgentTurnConfig[ 'ai' ],
			activeSite: { name: 'Acme', path: '', running: true, remoteSite: REMOTE_SITE },
			onEvent: ( event ) => {
				if ( event.type === 'message_end' && event.message.role === 'toolResult' ) {
					results.push( JSON.stringify( event.message.content ) );
				}
			},
		} );

		expect( await turn.result ).toEqual( {} );
		expect( onServer( `cat /var/www/html/${ note }` ) ).toBe( css );
		expect( results.join() ).toContain( 'http://acme.test' );
	} );

	it( 'says what went wrong with a folder the server doesn’t have', TEST, async () => {
		const { code, stdout, stderr } = await runCli(
			[ 'pull', '--path', sitePath, '--remote-site', 'ssh:acme:/var/www/missing' ],
			env
		);
		expect( code ).not.toBe( 0 );
		expect( stdout + stderr ).toContain( '/var/www/missing' );
		expect( stdout + stderr ).not.toContain( 'syntax error' );
	} );

	it( 'restores a server checkpoint and can undo the restore', TEST, async () => {
		const local = path.join( env.sitesDir, 'checkpoint-source' );
		const created = await runCli(
			[ 'site', 'create', '--name', 'Checkpoint Source', '--path', local, '--no-start' ],
			env
		);
		expect( created.code, created.stderr ).toBe( 0 );
		const remote = [ '--path', local, '--remote-site', REMOTE_SITE ];
		const checkpoint = ( ...args: string[] ) => runCli( [ 'checkpoint', ...args, ...remote ], env );
		const title = 'ServerOnlyCheckpointPost';
		onServer( `acme-wp post create --post_title=${ title } --post_status=publish` );
		expect( onServer( 'acme-posts' ) ).toContain( title );
		const pushed = await runCli( [ 'push', ...remote, '--options', 'sqls' ], env );
		expect( pushed.code, pushed.stderr ).toBe( 0 );
		expect( onServer( 'acme-posts' ) ).not.toContain( title );

		const list = await checkpoint( 'list', '--format', 'json' );
		expect( list.code ).toBe( 0 );
		const [ backup ] = JSON.parse( list.stdout );
		expect( backup.contents ).toContain( 'database' );
		expect( backup.savedBefore ).toBe( 'push' );
		expect( ( await checkpoint( 'list' ) ).stdout ).toContain( `${ backup.id } ` );
		const declined = await checkpoint( 'restore', backup.id );
		expect( declined.code ).not.toBe( 0 );
		expect( declined.stderr ).toContain( '--yes' );
		expect( onServer( 'acme-posts' ) ).not.toContain( title );

		const restored = await checkpoint( 'restore', backup.id, '--yes' );
		expect( restored.code, restored.stderr ).toBe( 0 );
		expect( onServer( 'acme-posts' ) ).toContain( title );
		// Its content is older than the last push, which must not pass for unchanged.
		const refused = await runCli( [ 'push', ...remote, '--options', 'sqls' ], env );
		expect( refused.code ).not.toBe( 0 );
		expect( refused.stdout + refused.stderr ).toContain( 'restored from a server checkpoint' );
		expect( onServer( 'acme-posts' ) ).toContain( title );
		const undo = /To undo, restore (push-\d+)/.exec( restored.stdout )?.[ 1 ];
		expect( undo ).toBeDefined();
		expect( await checkpoint( 'restore', undo!, '--yes' ) ).toMatchObject( { code: 0 } );
		expect( onServer( 'acme-posts' ) ).not.toContain( title );
	} );
} );
