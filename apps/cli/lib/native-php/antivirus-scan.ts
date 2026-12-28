import fs from 'node:fs';
import path from 'node:path';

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

// libuv runs file calls on four threads by default, so more would only queue.
const CONCURRENT_OPENS = 4;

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
 */
export async function scanWordPressFilesAhead(
	sitePath: string,
	signal: AbortSignal
): Promise< void > {
	if ( process.platform !== 'win32' ) {
		return;
	}

	const files: string[] = [];
	for ( const { folder, recursive } of WORDPRESS_PHP_FOLDERS ) {
		files.push( ...( await listPhpFiles( path.join( sitePath, folder ), recursive ) ) );
	}

	const remaining = files.values();
	const openRemaining = async () => {
		for ( const file of remaining ) {
			if ( signal.aborted ) {
				return;
			}
			try {
				await ( await fs.promises.open( file ) ).close();
			} catch {
				// PHP reports a file it can't open if it needs it.
			}
		}
	};
	await Promise.all( Array.from( { length: CONCURRENT_OPENS }, openRemaining ) );
}
