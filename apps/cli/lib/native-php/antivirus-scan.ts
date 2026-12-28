import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getPhpBinaryPath } from 'cli/lib/dependency-management/paths';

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

const PHP_PROCESSES = 4;

const OPEN_FILES_FROM_STDIN =
	'while ( ( $file = fgets( STDIN ) ) !== false ) { $handle = @fopen( rtrim( $file ), "rb" ); if ( $handle ) { fclose( $handle ); } }';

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

/**
 * Has antivirus software scan WordPress's PHP files several at a time.
 *
 * Microsoft Defender scans a file when it is first opened, and the open waits for it. PHP
 * opens the hundreds of files WordPress needs one by one, so on a new site, or after a
 * reboot, it spends most of a site start waiting. Later opens of a scanned file don't wait.
 * Runs alongside the site start: PHP benefits from every file this reaches first.
 *
 * PHP opens the files, not Node, because Studio's Defender prompt excludes PHP: people who
 * accepted it would otherwise get scans that they don't have today.
 */
export async function scanWordPressFilesAhead(
	sitePath: string,
	phpVersion: Parameters< typeof getPhpBinaryPath >[ 0 ],
	signal: AbortSignal
): Promise< void > {
	if ( process.platform !== 'win32' ) {
		return;
	}

	const files: string[] = [];
	for ( const { folder, recursive } of WORDPRESS_PHP_FOLDERS ) {
		files.push( ...( await listPhpFiles( path.join( sitePath, folder ), recursive ) ) );
	}
	if ( signal.aborted ) {
		return;
	}

	for ( let index = 0; index < PHP_PROCESSES; index++ ) {
		const php = spawn( getPhpBinaryPath( phpVersion ), [ '-n', '-r', OPEN_FILES_FROM_STDIN ], {
			signal,
			stdio: [ 'pipe', 'ignore', 'ignore' ],
			windowsHide: true,
		} );
		// The site start doesn't depend on this, and reports a PHP that can't run.
		php.on( 'error', () => {} );
		php.stdin.on( 'error', () => {} );
		php.stdin.end(
			files.filter( ( _file, position ) => position % PHP_PROCESSES === index ).join( '\n' )
		);
	}
}
