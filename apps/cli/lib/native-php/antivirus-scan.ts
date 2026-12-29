import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readConfig } from '@studio/common/lib/config/store';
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

/**
 * Has antivirus software scan WordPress's PHP files several at a time, and resolves when it has.
 *
 * Microsoft Defender scans a file when it is first opened, and the open waits for it. PHP
 * opens the hundreds of files WordPress needs one by one, so on a new site, or after a
 * reboot, it spends most of a site start waiting. Later opens of a scanned file don't wait.
 * A site start runs this alongside: PHP benefits from every file this reaches first.
 *
 * People who accepted Studio's Defender prompt have PHP excluded from scanning, so this would
 * only cost them time. PHP opens the files, not Node, so that an exclusion added any other
 * way covers this too.
 */
export async function scanWordPressFiles(
	sitePath: string,
	phpVersion: Parameters< typeof getPhpBinaryPath >[ 0 ],
	signal?: AbortSignal
): Promise< void > {
	if ( process.platform !== 'win32' || ( await isPhpExcludedFromDefender() ) ) {
		return;
	}

	const files: string[] = [];
	for ( const { folder, recursive } of WORDPRESS_PHP_FOLDERS ) {
		files.push( ...( await listPhpFiles( path.join( sitePath, folder ), recursive ) ) );
	}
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
