import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readConfig } from '@studio/common/lib/config/store';
import { getPhpBinaryPath } from 'cli/lib/dependency-management/paths';
import { getLoadedFilesListPaths } from './site-runtime';

// The folders holding nearly every file WordPress loads to install itself and to render a
// page, in the order it needs them. A flat folder has subfolders WordPress rarely loads.
const WORDPRESS_PHP_FOLDERS = [
	{ folder: 'wp-content/mu-plugins/sqlite-database-integration', recursive: true },
	{ folder: 'wp-includes', recursive: false },
	{ folder: 'wp-includes/html-api', recursive: true },
	{ folder: 'wp-includes/rest-api', recursive: true },
	{ folder: 'wp-includes/block-supports', recursive: true },
	{ folder: 'wp-includes/blocks', recursive: false },
	{ folder: 'wp-includes/widgets', recursive: true },
	{ folder: 'wp-admin/includes', recursive: false },
];

const PHP_PROCESSES = 8;

const OPEN_FILES_FROM_STDIN =
	'while ( ( $file = fgets( STDIN ) ) !== false ) { $handle = @fopen( rtrim( $file ), "rb" ); if ( $handle ) { fclose( $handle ); } }';

async function isPhpExcludedFromDefender(): Promise< boolean > {
	try {
		const { promptWindowsSpeedUpResult: answer } = ( await readConfig() ).desktop;
		// An older yes covered only the app.
		return answer?.response === 'yes' && answer.includesPhp === true;
	} catch {
		return false;
	}
}

async function listPhpFiles( folder: string, recursive: boolean ): Promise< string[] > {
	try {
		const files = await fs.promises.readdir( folder, { recursive } );
		return files
			.filter( ( file ) => file.endsWith( '.php' ) )
			.map( ( file ) => path.join( folder, file ) );
	} catch {
		// Not every WordPress version has every folder.
		return [];
	}
}

// The files the site loaded when it last started: WordPress's, and its plugins' and theme's.
// Site code runs in the process that writes the list, so nothing outside the site is trusted.
export async function listLoadedFiles( sitePath: string, listPath: string ): Promise< string[] > {
	try {
		const site = await fs.promises.realpath( sitePath );
		const files = ( await fs.promises.readFile( listPath, 'utf8' ) ).split( '\n' );
		return files.filter( ( file ) => {
			const relative = path.relative( site, file );
			return file && ! relative.startsWith( '..' ) && ! path.isAbsolute( relative );
		} );
	} catch {
		// The site hasn't started since Studio began keeping the list.
		return [];
	}
}

/**
 * Has antivirus software scan a site's PHP files several at a time, and resolves when it has.
 *
 * Microsoft Defender scans a file when it is first opened, and the open waits for it. PHP
 * opens the hundreds of files WordPress needs one by one, so on a new site, or after a
 * reboot, it spends most of a site start waiting. Later opens of a scanned file don't wait.
 * A site start runs this alongside: PHP benefits from every file this reaches first.
 * With a site's ID, the files it loaded last time go first, which covers its plugins and theme.
 *
 * People who accepted Studio's Defender prompt have PHP excluded from scanning, so this would
 * only cost them time. PHP opens the files, not Node, so that an exclusion added any other
 * way covers this too.
 */
export async function scanWordPressFiles(
	sitePath: string,
	phpVersion: Parameters< typeof getPhpBinaryPath >[ 0 ],
	signal?: AbortSignal,
	siteId?: string
): Promise< void > {
	if ( process.platform !== 'win32' || ( await isPhpExcludedFromDefender() ) ) {
		return;
	}

	const loadedFiles: string[] = [];
	for ( const listPath of siteId ? Object.values( getLoadedFilesListPaths( siteId ) ) : [] ) {
		loadedFiles.push( ...( await listLoadedFiles( sitePath, listPath ) ) );
	}
	const wordPressFiles: string[] = [];
	for ( const { folder, recursive } of WORDPRESS_PHP_FOLDERS ) {
		wordPressFiles.push( ...( await listPhpFiles( path.join( sitePath, folder ), recursive ) ) );
	}
	const files = [ ...new Set( [ ...loadedFiles, ...wordPressFiles ] ) ];
	if ( signal?.aborted ) {
		return;
	}

	const openFiles = ( paths: string[] ) =>
		new Promise< void >( ( resolve ) => {
			const php = spawn( getPhpBinaryPath( phpVersion ), [ '-n', '-r', OPEN_FILES_FROM_STDIN ], {
				signal,
				stdio: [ 'pipe', 'ignore', 'ignore' ],
				windowsHide: true,
			} );
			// Nothing depends on this, and a site start reports a PHP that can't run.
			php.on( 'error', () => resolve() );
			php.on( 'close', () => resolve() );
			php.stdin.on( 'error', () => {} );
			php.stdin.end( paths.join( '\n' ) );
		} );
	await Promise.all(
		Array.from( { length: PHP_PROCESSES }, ( _, index ) =>
			openFiles( files.filter( ( _file, position ) => position % PHP_PROCESSES === index ) )
		)
	);
}
