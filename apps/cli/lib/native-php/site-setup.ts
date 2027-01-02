import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_LOCALE } from '@studio/common/lib/locale';
import { escapePhpSingleQuotedString } from '@studio/common/lib/mu-plugins';
import {
	DEFAULT_ADMIN_EMAIL,
	DEFAULT_ADMIN_USERNAME,
	decodeAdminPassword,
} from '@studio/common/lib/passwords';
import { getSettingsWpConfigConstants } from '@studio/common/lib/wp-config-constants';
import { getWpCliPharPath } from 'cli/lib/dependency-management/paths';
import { isSqliteIntegrationInstalled } from 'cli/lib/sqlite-integration';
import { getWpCliPhpIniArgs } from 'cli/lib/wp-cli-php-ini';
import { ensurePhpBinaryAvailable } from '../dependency-management/php-binary';
import { runPhpCommand } from './php-process';
import {
	getLoadedFilesListPaths,
	getPackedFilesIndexPath,
	getSiteRuntimeDirectory,
} from './site-runtime';
import type { SupportedPHPVersion } from '@studio/common/types/php-versions';
import type { MysqlDatabase } from 'cli/lib/mysql';
import type { ServerConfig } from 'cli/lib/types/wordpress-server-ipc';

const WP_CONFIG_TRANSFORMER_PATH = path.resolve(
	import.meta.dirname,
	'php',
	'wp-config-transformer.php'
);

const DEFAULT_WP_CONFIG_CONSTANTS = { DB_NAME: 'wordpress' } as const;

const WP_CONFIG_CONSTANTS_IF_UNDEFINED = { WP_DEVELOPMENT_MODE: 'theme' } as const;

type Logger = ( ...args: Parameters< typeof console.log > ) => void;

type EnsureWpConfigOptions = Pick<
	ServerConfig,
	'enableDebugLog' | 'enableDebugDisplay' | 'enableScriptDebug' | 'environmentType'
> & {
	forceDefaultDatabaseName?: boolean;
	// Points the site at this database instead of SQLite's.
	mysql?: MysqlDatabase;
};

export async function ensureWpConfig(
	siteFolder: string,
	phpVersion: SupportedPHPVersion,
	signal?: AbortSignal,
	config?: EnsureWpConfigOptions
): Promise< void > {
	const wpConfigPath = path.join( siteFolder, 'wp-config.php' );
	const wpConfigSamplePath = path.join( siteFolder, 'wp-config-sample.php' );
	const ensureWpConfigScript = `
$transformer_path = $argv[1] ?? '';
$wp_config_path = $argv[2] ?? '';
$constants = json_decode( $argv[3] ?? '', true );
$constants_if_undefined = json_decode( $argv[4] ?? '{}', true );

require_once $transformer_path;

$transformer = WP_Config_Transformer::from_file( $wp_config_path );
$transformer->define_constants( $constants );
foreach ( $constants_if_undefined as $name => $value ) {
	if ( ! $transformer->constant_exists( $name ) ) {
		$transformer->define_constant( $name, $value );
	}
}
$transformer->to_file( $wp_config_path );
`;

	if ( ! fs.existsSync( wpConfigPath ) && fs.existsSync( wpConfigSamplePath ) ) {
		await fs.promises.copyFile( wpConfigSamplePath, wpConfigPath );
	}

	const shouldSetDefaultDatabaseName =
		config?.forceDefaultDatabaseName ?? ( await isSqliteIntegrationInstalled( siteFolder ) );
	const { mysql } = config ?? {};
	const constants = {
		...( shouldSetDefaultDatabaseName ? DEFAULT_WP_CONFIG_CONSTANTS : {} ),
		...( mysql
			? {
					DB_HOST: mysql.host,
					DB_USER: mysql.user,
					DB_PASSWORD: mysql.password,
					DB_NAME: mysql.name,
			  }
			: {} ),
		...getSettingsWpConfigConstants( config ?? {} ),
	};
	await ensurePhpBinaryAvailable( phpVersion );

	try {
		await runPhpCommand(
			[
				'-r',
				ensureWpConfigScript,
				WP_CONFIG_TRANSFORMER_PATH,
				wpConfigPath,
				JSON.stringify( constants ),
				JSON.stringify( WP_CONFIG_CONSTANTS_IF_UNDEFINED ),
			],
			{ phpVersion, signal }
		);
	} catch ( error ) {
		throw new Error(
			`Failed to ensure wp-config.php constants: ${
				error instanceof Error ? error.message : String( error )
			}`
		);
	}
}

// Sets open_basedir with ini_set() rather than `-d` on the worker command line:
// php-src disables the realpath cache whenever open_basedir is set at request
// startup, which made Site directory sites 3–7× slower on Windows (#6451).
// A runtime value resets at the end of each request, so every request starts
// with the cache on and this sets the jail again before any site code runs.
// Fails closed: a request that can't be jailed gets a 500, never an unjailed run.
function getOpenBasedirSnippet( openBasedir: string[] ): string {
	if ( ! openBasedir.length ) {
		return '';
	}
	const escapedOpenBasedir = escapePhpSingleQuotedString( openBasedir.join( path.delimiter ) );
	return `( static function () {
	$open_basedir = '${ escapedOpenBasedir }';
	if ( ini_get( 'open_basedir' ) === $open_basedir ) {
		return;
	}
	if ( false === ini_set( 'open_basedir', $open_basedir ) || ini_get( 'open_basedir' ) !== $open_basedir ) {
		http_response_code( 500 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		echo 'Studio could not limit this site to its directory, so it did not run the request.';
		exit;
	}
} )();
`;
}

// Once per start, lists the files WordPress loads for the request that checks the site is up, the
// home page and the dashboard, for scanWordPressFiles() to have scanned early in the next start.
// The lists are outside the site, so they are opened before open_basedir is set.
function getLoadedFilesSnippet( siteId: string ): string {
	const { start, home, dashboard } = getLoadedFilesListPaths( siteId );
	return `( static function () {
	$is_start_check = isset( $_SERVER['HTTP_X_STUDIO_START_CHECK'] );
	$lists = array(
		'/' => '${ escapePhpSingleQuotedString( home ) }',
		'/wp-admin/' => '${ escapePhpSingleQuotedString( dashboard ) }',
	);
	$path = $is_start_check
		? '${ escapePhpSingleQuotedString( start ) }'
		: ( $lists[ $_SERVER['REQUEST_URI'] ?? '' ] ?? '' );
	if ( '' === $path || ( is_file( $path ) && filesize( $path ) && filemtime( $path ) >= ${ Math.floor(
		Date.now() / 1000
	) } ) ) {
		return;
	}
	$list = @fopen( $path, 'c' );
	if ( ! $list ) {
		return;
	}
	register_shutdown_function( static function () use ( $list, $is_start_check ) {
		// The start check is redirected to the site's own address. A redirected page didn't load.
		if ( $is_start_check || 200 === http_response_code() ) {
			ftruncate( $list, 0 );
			fwrite( $list, implode( "\\n", get_included_files() ) );
		}
		fclose( $list );
	} );
} )();
`;
}

const PACKED_FILES_PATH = path.resolve(
	import.meta.dirname,
	// Bundled next to the CLI's php folder; two folders deeper in the source.
	import.meta.dirname.endsWith( 'native-php' ) ? '../..' : '.',
	'php',
	'packed-files.php'
);

// The request that checks the site is up loads WordPress from the site's ZIP, if it has one. The
// ZIP is outside the site, so it is opened before open_basedir is set.
function getPackedFilesSnippet( siteId: string ): string {
	return `if ( isset( $_SERVER['HTTP_X_STUDIO_START_CHECK'] ) && is_file( '${ escapePhpSingleQuotedString(
		getPackedFilesIndexPath( siteId )
	) }' ) ) {
	require_once '${ escapePhpSingleQuotedString( PACKED_FILES_PATH ) }';
	Studio_Packed_Files::start( '${ escapePhpSingleQuotedString(
		getPackedFilesIndexPath( siteId )
	) }' );
}
`;
}

function getSiteUrlPrependContent(
	siteUrl: string,
	originalAutoPrependFile?: string,
	openBasedir: string[] = [],
	windowsSnippet = ''
): string {
	const escapedSiteUrl = escapePhpSingleQuotedString( siteUrl );
	const chained = originalAutoPrependFile
		? `require '${ escapePhpSingleQuotedString( originalAutoPrependFile ) }';`
		: '';

	// Define WP_HOME/WP_SITEURL before WordPress boots so the site serves from
	// the local URL even when the DB still holds a remote one. Running pre-boot
	// means derived URLs (WP_CONTENT_URL, etc.) resolve locally too.
	return `<?php
${ windowsSnippet }${ getOpenBasedirSnippet( openBasedir ) }if ( ! defined( 'WP_HOME' ) ) {
	define( 'WP_HOME', '${ escapedSiteUrl }' );
}
if ( ! defined( 'WP_SITEURL' ) ) {
	define( 'WP_SITEURL', '${ escapedSiteUrl }' );
}
${ chained }
`;
}

/**
 * Writes the auto_prepend_file that every server request runs first: it jails
 * the request to `openBasedir` when that is non-empty, and forces WordPress to
 * serve from the local URL. Returns the path to use as auto_prepend_file. For
 * imported sites it chains to reprint's own runtime.php, which runs jailed.
 * Each site has one, rewritten on every start, once the previous workers have stopped.
 */
export function writeSiteUrlPrependFile(
	siteId: string,
	siteUrl: string,
	originalAutoPrependFile?: string,
	openBasedir: string[] = []
): string {
	const dir = getSiteRuntimeDirectory( siteId );
	fs.mkdirSync( dir, { recursive: true } );
	const prependPath = path.join( dir, 'prepend.php' );
	fs.writeFileSync(
		prependPath,
		getSiteUrlPrependContent(
			siteUrl,
			originalAutoPrependFile,
			openBasedir,
			process.platform === 'win32'
				? getLoadedFilesSnippet( siteId ) + getPackedFilesSnippet( siteId )
				: ''
		)
	);
	return prependPath;
}

async function isWordPressInstalled(
	siteFolder: string,
	phpVersion: SupportedPHPVersion,
	signal: AbortSignal
): Promise< boolean > {
	// SHORTINIT stops wp-settings.php once the database drop-in is loaded, before the
	// site's plugins and theme, whose fatal error would otherwise fail the check
	// and keep the site from starting.
	const installationCheckScript = `
error_reporting( E_ERROR );
ini_set( 'display_errors', '0' );
define( 'SHORTINIT', true );

$wp_load = getcwd() . '/wp-load.php';
if ( ! file_exists( $wp_load ) ) {
	echo '0';
	exit( 0 );
}
require_once $wp_load;
echo is_blog_installed() ? '1' : '0';
`;

	let stdout = '';
	try {
		const result = await runPhpCommand( [ '-r', installationCheckScript ], {
			phpVersion,
			siteFolder,
			signal,
			mode: 'capture',
		} );
		stdout = result.stdout;
	} catch ( error ) {
		throw new Error(
			`Failed to check WordPress installation status: ${
				error instanceof Error ? error.message : String( error )
			}`
		);
	}

	const status = stdout.trim();
	return status === '1';
}

function isCoreLanguagePackInstalled( sitePath: string, locale: string ): boolean {
	const languagesDir = path.join( sitePath, 'wp-content', 'languages' );
	return [ `${ locale }.l10n.php`, `${ locale }.mo` ].some( ( file ) =>
		fs.existsSync( path.join( languagesDir, file ) )
	);
}

/**
 * Installs WordPress unless it already is. Returns whether it ran the installer,
 * which also creates the admin user with the configured credentials.
 */
export async function installWordPress(
	config: ServerConfig,
	phpVersion: SupportedPHPVersion,
	signal: AbortSignal,
	finishInstallPath: string,
	logToConsole: Logger,
	skipInstallationCheck = false
): Promise< boolean > {
	const alreadyInstalled =
		! skipInstallationCheck &&
		( await isWordPressInstalled( config.sitePath, phpVersion, signal ) );
	if ( alreadyInstalled ) {
		logToConsole( `WordPress already installed; skipping installer` );
		return false;
	}

	const siteTitle = config.siteTitle ?? 'My WordPress Website';
	const username = config.adminUsername ?? DEFAULT_ADMIN_USERNAME;
	const password = decodeAdminPassword( config.adminPassword );
	const email = config.adminEmail ?? DEFAULT_ADMIN_EMAIL;
	const siteUrl = config.absoluteUrl ?? `http://localhost:${ config.port }`;
	// WP-CLI defaults to en_US; Studio's DEFAULT_LOCALE of "en" is not a WP locale code.
	const locale =
		config.siteLanguage && config.siteLanguage !== DEFAULT_LOCALE ? config.siteLanguage : undefined;

	await runPhpCommand(
		[
			...getWpCliPhpIniArgs(),
			getWpCliPharPath(),
			'core',
			'install',
			`--path=${ config.sitePath }`,
			`--url=${ siteUrl }`,
			`--title=${ siteTitle }`,
			`--admin_user=${ username }`,
			`--admin_password=${ password }`,
			`--admin_email=${ email }`,
			...( locale ? [ `--locale=${ locale }` ] : [] ),
			'--skip-email',
			`--require=${ finishInstallPath }`,
		],
		{ phpVersion, signal }
	);

	// `core install --locale` doesn't download translations, and WordPress only accepts a WPLANG
	// whose pack is installed, so fetch the core pack when Studio didn't bundle it for this locale.
	if ( locale && ! isCoreLanguagePackInstalled( config.sitePath, locale ) ) {
		try {
			await runPhpCommand(
				[
					...getWpCliPhpIniArgs(),
					getWpCliPharPath(),
					'language',
					'core',
					'install',
					locale,
					`--path=${ config.sitePath }`,
				],
				{ phpVersion, signal }
			);
		} catch ( error ) {
			logToConsole(
				`Failed to install the ${ locale } language pack: ${
					error instanceof Error ? error.message : String( error )
				}`
			);
		}
	}

	if ( locale ) {
		try {
			await runPhpCommand(
				[
					...getWpCliPhpIniArgs(),
					getWpCliPharPath(),
					'option',
					'update',
					'WPLANG',
					locale,
					`--path=${ config.sitePath }`,
				],
				{ phpVersion, signal }
			);
		} catch ( error ) {
			// Best-effort: site can still function in English if setting WPLANG fails.
			logToConsole(
				`Failed to set WPLANG to ${ locale }: ${
					error instanceof Error ? error.message : String( error )
				}`
			);
		}
	}
	return true;
}
