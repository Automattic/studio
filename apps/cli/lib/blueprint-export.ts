import { once } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { __, sprintf } from '@wordpress/i18n';
import { ZipArchive } from 'archiver';
import { glob } from 'glob';
import { DefaultExporter } from 'cli/lib/import-export/export/exporters/default-exporter';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

// A Blueprint of the whole site: the `wp-content` a full export carries (plugins, themes, media) and
// its SQLite database, users included. WordPress Studio installs WordPress before it applies a
// Blueprint, so the steps below lay the copy over that install, then give it back its address and
// the admin account the person opening it signs in with. The runner points `runPHP` string literals
// that start with `/wordpress/` at the site, and runs WP-CLI from the site's root.
const NEW_SITE_FILE = '.studio-blueprint-site.json';
const FINISH_FILE = 'studio-blueprint-finish.php';
const DATABASE = 'wp-content/database/.ht.sqlite';

type SiteInfo = { prefix: string; urls: string[] };

const SITE_INFO_PHP = `
global $wpdb;
echo wp_json_encode( array(
	'prefix' => $wpdb->prefix,
	'urls'   => array_values( array_unique( array( home_url(), site_url() ) ) ),
) );
`;

// Before the copy replaces it, what the new site keeps: its address and its admin account.
const SAVE_NEW_SITE_PHP = `<?php
require '/wordpress/wp-load.php';
global $wpdb;
$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID' ) );
file_put_contents( '/wordpress/${ NEW_SITE_FILE }', wp_json_encode( array(
	'url'    => get_option( 'siteurl' ),
	'prefix' => $wpdb->prefix,
	'admin'  => $admins ? array(
		'login' => $admins[0]->user_login,
		'pass'  => $admins[0]->user_pass,
		'email' => $admins[0]->user_email,
	) : null,
) ) );
`;

function getFinishPhp( info: SiteInfo ) {
	return `<?php
// Run by WP-CLI once the copy's database is in: gives the site its new address and its admin
// account back, then removes what the copy left behind.
global $wpdb;
$site = json_decode( file_get_contents( ABSPATH . '${ NEW_SITE_FILE }' ), true );
$admin = $site['admin'];
if ( $admin ) {
	$user = get_user_by( 'login', $admin['login'] );
	$id = $user ? $user->ID : wp_insert_user( array(
		'user_login' => $admin['login'],
		'user_pass'  => wp_generate_password(),
		'role'       => 'administrator',
	) );
	if ( ! is_wp_error( $id ) ) {
		$wpdb->update( $wpdb->users, array( 'user_pass' => $admin['pass'], 'user_email' => $admin['email'] ), array( 'ID' => $id ) );
		clean_user_cache( $id );
		( new WP_User( $id ) )->set_role( 'administrator' );
	}
}
$wpdb->query( "DELETE FROM {$wpdb->usermeta} WHERE meta_key = 'session_tokens'" );
if ( $site['prefix'] !== $wpdb->prefix ) {
	foreach ( $wpdb->get_col( 'SHOW TABLES' ) as $table ) {
		if ( 0 === strpos( $table, $site['prefix'] ) && 0 !== strpos( $table, $wpdb->prefix ) ) {
			$wpdb->query( "DROP TABLE \`$table\`" );
		}
	}
}
foreach ( ${ phpArray( info.urls ) } as $url ) {
	$host = preg_replace( '~^https?://~', '', $url );
	foreach ( array( 'http://', 'https://', 'http%3A%2F%2F', 'https%3A%2F%2F', 'http:\\\\/\\\\/', 'https:\\\\/\\\\/' ) as $scheme ) {
		WP_CLI::runcommand(
			'search-replace ' . escapeshellarg( $scheme . $host ) . ' ' . escapeshellarg( $site['url'] ) . ' --skip-columns=guid --skip-plugins --skip-themes --quiet',
			array( 'launch' => false, 'exit_error' => false )
		);
	}
}
unlink( ABSPATH . '${ NEW_SITE_FILE }' );
unlink( __FILE__ );
`;
}

function phpString( value: string ): string {
	return `'${ value.replace( /[\\']/g, '\\$&' ) }'`;
}

function phpArray( values: string[] ): string {
	return `array( ${ values.map( phpString ).join( ', ' ) } )`;
}

async function wpCli( site: ConfigSite, args: string[] ): Promise< string > {
	await using command = await runWpCliCommand( site, [ '--no-color', ...args ] );
	const [ stdout, stderr, exitCode ] = await Promise.all( [
		command.response.stdoutText,
		command.response.stderrText,
		command.response.exitCode,
	] );
	if ( exitCode !== 0 ) {
		throw new LoggerError(
			sprintf( __( 'Could not read the site: %s' ), stderr.trim() ),
			undefined,
			'blueprint_export'
		);
	}
	return stdout;
}

function getBlueprint( info: SiteInfo ) {
	return {
		$schema: 'https://playground.wordpress.net/blueprint-schema.json',
		landingPage: '/',
		steps: [
			{ step: 'runPHP', code: SAVE_NEW_SITE_PHP },
			{
				step: 'unzip',
				zipFile: { resource: 'bundled', path: '/wp-content.zip' },
				extractToPath: '/wordpress/wp-content',
			},
			{
				step: 'runPHP',
				code: `<?php foreach ( array( '', '-wal', '-shm' ) as $suffix ) { @unlink( '/wordpress/${ DATABASE }' . $suffix ); } $config = '/wordpress/wp-config.php'; file_put_contents( $config, preg_replace( '/\\$table_prefix\\s*=\\s*[^;]*;/', '$table_prefix = ' . var_export( ${ phpString(
					info.prefix
				) }, true ) . ';', file_get_contents( $config ), 1 ) );`,
			},
			{
				step: 'unzip',
				zipFile: { resource: 'bundled', path: '/database.zip' },
				extractToPath: `/wordpress/${ path.posix.dirname( DATABASE ) }`,
			},
			{
				step: 'wp-cli',
				command: `wp eval-file wp-content/${ FINISH_FILE } --skip-plugins --skip-themes`,
			},
		],
	};
}

// Stored from buffers, so each entry's size is in its header: the runner's `unzip` step reads entries
// whose sizes come after the data (as streamed entries have) as empty files.
async function zip(
	zipPath: string,
	files: { name: string; sourcePath?: string; content?: string }[]
): Promise< void > {
	const output = fs.createWriteStream( zipPath );
	const archive = new ZipArchive( { store: true } );
	const closed = once( output, 'close' );
	archive.pipe( output );
	for ( const { name, sourcePath, content } of files ) {
		const appended = once( archive, 'entry' );
		archive.append(
			sourcePath ? await fs.promises.readFile( sourcePath ) : Buffer.from( content ?? '' ),
			{ name }
		);
		await appended;
	}
	await archive.finalize();
	await closed;
}

// What a full export carries of `wp-content`, without WordPress Studio's own files.
async function listWpContent( site: ConfigSite ) {
	const exporter = new DefaultExporter( {
		site,
		backupFile: '',
		includes: { wpContent: true, database: false },
		phpVersion: DEFAULT_PHP_VERSION,
	} );
	const wpContent = path.join( site.path, 'wp-content' );
	const names = await glob( '**/*', {
		cwd: wpContent,
		dot: true,
		follow: true,
		nodir: true,
		ignore: {
			childrenIgnored: ( directory ) => {
				const relative = path.join( 'wp-content', directory.relative() );
				return (
					exporter.isExactPathExcluded( relative ) ||
					exporter.isPathExcludedByPattern( relative, 'directory' )
				);
			},
		},
		posix: true,
	} );
	return names.flatMap( ( name ) => {
		const relative = path.join( 'wp-content', name );
		if (
			exporter.isExactPathExcluded( relative ) ||
			exporter.isPathExcludedByPattern( relative )
		) {
			return [];
		}
		try {
			return [ { name, sourcePath: fs.realpathSync( path.join( wpContent, name ) ) } ];
		} catch {
			return [];
		}
	} );
}

// A consistent copy, since the site may be serving requests.
async function snapshotDatabase( site: ConfigSite, destination: string ) {
	const source = path.join( site.path, DATABASE );
	if ( ! fs.existsSync( source ) ) {
		throw new LoggerError(
			__( 'Only a site with a SQLite database can be exported as a Blueprint.' ),
			undefined,
			'blueprint_export'
		);
	}
	const { DatabaseSync } = await import( 'node:sqlite' );
	const database = new DatabaseSync( source, { readOnly: true, timeout: 5000 } );
	try {
		database.prepare( 'VACUUM INTO ?' ).run( destination );
	} finally {
		database.close();
	}
}

/**
 * Writes a Blueprint of the whole site, which opens in WordPress Studio as a copy of it.
 */
export async function exportBlueprint( site: ConfigSite, zipPath: string ): Promise< void > {
	const info = JSON.parse( await wpCli( site, [ 'eval', SITE_INFO_PHP ] ) ) as SiteInfo;
	const staging = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-blueprint-' ) );
	try {
		const database = path.join( staging, path.posix.basename( DATABASE ) );
		await snapshotDatabase( site, database );
		await zip( path.join( staging, 'database.zip' ), [
			{ name: path.posix.basename( DATABASE ), sourcePath: database },
		] );
		await zip( path.join( staging, 'wp-content.zip' ), [
			...( await listWpContent( site ) ),
			{ name: FINISH_FILE, content: getFinishPhp( info ) },
		] );
		await zip( zipPath, [
			{ name: 'blueprint.json', content: JSON.stringify( getBlueprint( info ), null, '\t' ) },
			{ name: 'wp-content.zip', sourcePath: path.join( staging, 'wp-content.zip' ) },
			{ name: 'database.zip', sourcePath: path.join( staging, 'database.zip' ) },
		] );
	} finally {
		await fs.promises.rm( staging, { recursive: true, force: true } );
	}
}
