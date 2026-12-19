import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { expandBraces, isCoreFile, serverPath } from '../live';
import { sshSites } from '../sites';
import { HOST_PROFILES, useFakeServer } from './fake-ssh';
import type { LiveSiteAccess } from '../../types';

// WP-CLI that logs each command.
const FAKE_WP = `#!/bin/sh
printf '%s\\n' "$*" >> "$HOME/wp.log"
case "$1 $2" in
	'option get') echo "Acme's blog" ;;
	'post create') echo "Created from $(cat "$3")" ;;
	'option bogus') echo 'Error: no such command' >&2; exit 1 ;;
esac
`;

function write( file: string, content: string ) {
	mkdirSync( path.dirname( file ), { recursive: true } );
	writeFileSync( file, content );
}

describe.skipIf( process.platform === 'win32' ).each( HOST_PROFILES )(
	'a live SSH site on $name',
	( profile ) => {
		const server = useFakeServer( FAKE_WP, profile );
		const root = () => path.join( server.dir, 'www' );
		// Where Studio's folder is, as the server's `pwd -P` names the home folder.
		const home = () => realpathSync( server.dir );
		const wpLog = () => readFileSync( path.join( server.dir, 'wp.log' ), 'utf8' );

		async function withLive( run: ( live: LiveSiteAccess ) => Promise< void > ) {
			write( path.join( root(), 'wp-includes/version.php' ), '<?php' );
			write( path.join( root(), 'wp-content/themes/acme/style.css' ), 'body {}\n' );
			const live = ( await sshSites.openLive!( undefined, {
				id: `deploy@acme.test:${ root() }`,
				name: 'Acme',
				url: 'https://acme.test',
				contentDir: path.join( root(), 'wp-content' ),
			} ) )!;
			try {
				await run( live );
			} finally {
				await live.close();
			}
		}

		it( 'keeps its connection for the next turn, which opens with one SSH command', async () => {
			const calls = () =>
				readFileSync( path.join( server.dir, 'args.log' ), 'utf8' )
					.trim()
					.split( '\n' )
					.map( ( call ) => /ControlMaster=yes|-O \w+/.exec( call )?.[ 0 ] ?? 'command' );
			await withLive( async () => {} );
			const first = calls();
			expect( first ).toContain( 'ControlMaster=yes' );
			expect( first ).not.toContain( '-O exit' );
			await withLive( async ( live ) => {
				// A check of the kept connection, then the WP-CLI check and the drafts folder in one command.
				expect( calls().slice( first.length ) ).toEqual( [ '-O check', 'command' ] );
				expect( existsSync( live.drafts ) ).toBe( true );
			} );
		} );

		it( 'writes files byte for byte', async () => {
			const css = `body { content: "it's \\"quoted\\" $HOME \`x\` %s"; }\n\n/* é 日本 🙂 */\n`;
			await withLive( async ( live ) => {
				expect( live.drafts ).toBe( path.join( home(), '.studio-sync/drafts' ) );
				const style = path.join( root(), 'wp-content/themes/acme/style.css' );
				const added = path.join( root(), 'wp-content/themes/acme/parts/new.html' );
				await live.files.write( style, css );
				await live.files.write( style, 'again' );
				await live.files.write( added, '<p>new</p>' );
				await live.files.write( path.join( live.drafts, 'page.html' ), '<p>draft</p>' );
				const image = path.join( root(), 'wp-content/uploads/hero.webp' );
				const bytes = Buffer.from( Array.from( { length: 256 }, ( _, index ) => index ) );
				await live.files.write( image, bytes );
				expect( readFileSync( image ) ).toEqual( bytes );

				expect( readFileSync( style, 'utf8' ) ).toBe( 'again' );
				expect( new TextDecoder().decode( await live.files.read( added ) ) ).toBe( '<p>new</p>' );
				expect( readFileSync( path.join( home(), '.studio-sync/drafts/page.html' ), 'utf8' ) ).toBe(
					'<p>draft</p>'
				);
			} );
		} );

		it( 'removes staged uploads even if WordPress cannot run', async () => {
			await withLive( async ( live ) => {
				const file = path.join( live.drafts, '.studio-photo.tmp' );
				await live.files.write( file, 'image' );
				await live.files.remove( file );
				expect( existsSync( file ) ).toBe( false );
				await live.files.remove( file );
				await expect(
					live.files.remove( path.join( root(), 'wp-config.php' ) )
				).rejects.toMatchObject( { code: 'ssh_live_core' } );
			} );
		} );

		it( 'leaves WordPress itself, its config and other folders alone', async () => {
			await withLive( async ( live ) => {
				for ( const file of [ 'wp-includes/version.php', 'wp-config.php', 'index.php' ] ) {
					await expect( live.files.write( path.join( root(), file ), 'x' ) ).rejects.toMatchObject(
						{ code: 'ssh_live_core' }
					);
				}
				await expect( live.files.read( path.join( server.dir, 'wp.log' ) ) ).rejects.toMatchObject(
					{ code: 'ssh_live_path' }
				);
				await expect(
					live.files.write( path.join( root(), '../elsewhere.php' ), 'x' )
				).rejects.toMatchObject( { code: 'ssh_live_path' } );
				expect(
					new TextDecoder().decode(
						await live.files.read( path.join( root(), 'wp-includes/version.php' ) )
					)
				).toBe( '<?php' );
				expect( existsSync( path.join( root(), 'wp-config.php' ) ) ).toBe( false );
			} );
		} );

		it( 'runs WP-CLI with the site loaded', async () => {
			await withLive( async ( live ) => {
				await expect( live.wpCli( [ 'option', 'get', 'blogname' ] ) ).resolves.toEqual( {
					exitCode: 0,
					stdout: "Acme's blog\n",
					stderr: '',
				} );

				const draft = path.join( live.drafts, 'page.html' );
				await live.files.write( draft, '<!-- wp:paragraph --><p>Hi "there"</p>' );
				await expect(
					live.wpCli( [ 'post', 'create', draft, '--post_title=It’s "new"' ] )
				).resolves.toMatchObject( {
					exitCode: 0,
					stdout: 'Created from <!-- wp:paragraph --><p>Hi "there"</p>\n',
				} );
				await expect( live.wpCli( [ 'option', 'bogus' ] ) ).resolves.toEqual( {
					exitCode: 1,
					stdout: '',
					stderr: 'Error: no such command\n',
				} );
			} );
			expect( wpLog() ).toContain(
				`post create ${ home() }/.studio-sync/drafts/page.html --post_title=It’s "new"`
			);
		} );

		it( 'lists, finds and searches the site’s files', async () => {
			write(
				path.join( root(), 'wp-content/themes/acme/functions.php' ),
				"<?php\nadd_action( 'init', 'acme' );\n"
			);
			write( path.join( root(), 'wp-content/themes/acme/node_modules/x.php' ), 'add_action' );
			await withLive( async ( live ) => {
				const theme = path.join( root(), 'wp-content/themes/acme' );
				expect( ( await live.files.list( theme ) ).sort() ).toEqual( [
					'functions.php',
					'node_modules',
					'style.css',
				] );
				expect( await live.files.type( path.join( theme, 'node_modules' ) ) ).toBe( 'directory' );
				expect( await live.files.type( path.join( theme, 'missing.php' ) ) ).toBeUndefined();
				expect( await live.files.glob( '*.php', root(), { ignore: [], limit: 10 } ) ).toEqual( [
					'wp-content/themes/acme/functions.php',
					'wp-includes/version.php',
				] );
				expect(
					await live.files.grep( { pattern: "add_action( 'init'", literal: true, limit: 10 } )
				).toBe( "wp-content/themes/acme/functions.php:2:add_action( 'init', 'acme' );\n" );
				await expect( live.files.grep( { pattern: 'nothing here', limit: 10 } ) ).resolves.toBe(
					''
				);
			} );
		} );

		it( 'searches with plain, brace and path globs', async () => {
			const theme = path.join( root(), 'wp-content/themes/acme' );
			write( path.join( theme, 'a.php' ), 'needle\n' );
			write( path.join( theme, 'b.js' ), 'needle\n' );
			write( path.join( theme, 'c.css' ), 'needle\n' );
			write( path.join( theme, 'd.txt' ), 'needle\n' );
			write( path.join( theme, 'parts/e.css' ), 'needle\n' );
			write( path.join( root(), 'wp-content/plugins/p/f.css' ), 'needle\n' );
			await withLive( async ( live ) => {
				const search = async ( glob?: string ) =>
					( await live.files.grep( { pattern: 'needle', glob, limit: 50 } ) )
						.split( '\n' )
						.filter( Boolean )
						.map( ( line ) => line.split( ':' )[ 0 ].replace( 'wp-content/', '' ) )
						.sort();
				const t = 'themes/acme/';
				expect( await search() ).toHaveLength( 6 );
				expect( await search( '*.css' ) ).toEqual( [
					'plugins/p/f.css',
					`${ t }c.css`,
					`${ t }parts/e.css`,
				] );
				const braces = await search( '*.{php,js,css}' );
				expect( braces ).toEqual(
					[
						...( await search( '*.php' ) ),
						...( await search( '*.js' ) ),
						...( await search( '*.css' ) ),
					].sort()
				);
				expect( braces ).toHaveLength( 5 );
				expect( await search( '**/*.php' ) ).toEqual( [ `${ t }a.php` ] );
				expect( await search( 'wp-content/themes/**/*.{css,js}' ) ).toEqual( [
					`${ t }b.js`,
					`${ t }c.css`,
					`${ t }parts/e.css`,
				] );
				expect( await search( 'wp-content/plugins/*.css' ) ).toEqual( [] );
			} );
		} );

		it( 'keeps WordPress Studio’s folder in WP Engine’s private folder, out of searches', async () => {
			const studioFolder = path.join( root(), '_wpeprivate/.studio-sync' );
			write( path.join( studioFolder, 'push-1/db.sql' ), "add_action( 'init' );\n" );
			write( path.join( studioFolder, 'push-1/backup.php' ), "add_action( 'init' );\n" );
			await withLive( async ( live ) => {
				expect( live.drafts ).toBe(
					path.join( realpathSync( root() ), '_wpeprivate/.studio-sync/drafts' )
				);
				await live.files.write( path.join( live.drafts, 'page.php' ), "add_action( 'init' );\n" );
				expect( await live.files.glob( '*.php', root(), { ignore: [], limit: 10 } ) ).toEqual( [
					'wp-includes/version.php',
				] );
				await expect(
					live.files.grep( { pattern: "add_action( 'init'", literal: true, limit: 10 } )
				).resolves.toBe( '' );
			} );
		} );
	}
);

describe( 'expandBraces', () => {
	it( 'expands groups, nested groups and several groups', () => {
		expect( expandBraces( '*.css' ) ).toEqual( [ '*.css' ] );
		expect( expandBraces( '*.{php,js}' ) ).toEqual( [ '*.php', '*.js' ] );
		expect( expandBraces( '*.{php,j{s,sx}}' ) ).toEqual( [ '*.php', '*.js', '*.jsx' ] );
		expect( expandBraces( '{a,b}/*.{c,d}' ) ).toEqual( [ 'a/*.c', 'a/*.d', 'b/*.c', 'b/*.d' ] );
		expect( expandBraces( '*.{php' ) ).toEqual( [ '*.{php' ] );
	} );
} );

describe( 'live SSH site rules', () => {
	it( 'reads paths the way the server does, also from Windows', () => {
		expect( serverPath( 'C:\\var\\www\\wp-content\\a.php' ) ).toBe( '/var/www/wp-content/a.php' );
		expect( serverPath( '/var/www/./wp-content/../a.php' ) ).toBe( '/var/www/a.php' );
	} );

	it( 'treats WordPress’s own files as core, and the site’s as its own', () => {
		expect( isCoreFile( '/var/www', '/var/www/wp-admin/index.php' ) ).toBe( true );
		expect( isCoreFile( '/var/www', '/var/www/wp-config.php' ) ).toBe( true );
		expect( isCoreFile( '/var/www', '/var/www/wp-content/plugins/wp-admin.php' ) ).toBe( false );
		expect( isCoreFile( '/var/www', '/var/www/.htaccess' ) ).toBe( false );
	} );
} );
