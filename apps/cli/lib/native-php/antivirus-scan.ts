import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { readConfig } from '@studio/common/lib/config/store';
import { getPhpBinaryPath } from 'cli/lib/dependency-management/paths';
import { getDefaultPhpArgs } from './config';
import { getLoadedFilesListPaths, getPackedFilesIndexPath } from './site-runtime';
import type { SupportedPHPVersion } from '@studio/common/types/php-versions';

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
const BACKGROUND_PHP_PROCESSES = 4;

// Every start rewrites a few files, such as wp-config.php, and a start soon has this many scanned.
const MAX_UNPACKED_FILES = 25;

// Opens the files listed as JSON lines, and prints those that antivirus software blocks: it can't
// open them. With a file's packed time, size and hash, also prints it if only its contents changed.
const CHECK_FILES_FROM_STDIN = `while ( ( $line = fgets( STDIN ) ) !== false ) {
	[ $file, $modified, $size, $hash ] = json_decode( $line, true ) + array( null, null, null, null );
	$handle = @fopen( $file, "rb" );
	if ( $handle ) {
		fclose( $handle );
		if ( null === $hash || filemtime( $file ) !== $modified || filesize( $file ) !== $size || md5_file( $file ) === $hash ) {
			continue;
		}
	} elseif ( ! file_exists( $file ) ) {
		continue;
	}
	echo $file, "\\n";
}`;

const PACK_SCRIPT_PATH = path.resolve(
	import.meta.dirname,
	// Bundled next to the CLI's php folder; two folders deeper in the source.
	import.meta.dirname.endsWith( 'native-php' ) ? '../..' : '.',
	'php',
	'pack-site-files.php'
);

type PackedFilesIndex = {
	zip: string;
	files: Record< string, [ string, number, number, string ] >;
};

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
	phpVersion: SupportedPHPVersion,
	signal?: AbortSignal,
	siteId?: string
): Promise< void > {
	if ( process.platform !== 'win32' || ( await isPhpExcludedFromDefender() ) ) {
		return;
	}

	const lists = siteId ? getLoadedFilesListPaths( siteId ) : undefined;
	const loadedFiles: string[] = [];
	for ( const listPath of lists ? Object.values( lists ) : [] ) {
		loadedFiles.push( ...( await listLoadedFiles( sitePath, listPath ) ) );
	}
	const packed = siteId ? await readPackedFilesIndex( siteId ) : undefined;
	if ( packed ) {
		// The start reads the rest from the ZIP, and refreshPackedFiles() has them scanned after it.
		const unpacked = await listFilesToPack( loadedFiles, packed );
		await checkFiles(
			unpacked.map( ( file ) => [ file ] ),
			phpVersion,
			signal
		);
		return;
	}
	const wordPressFiles: string[] = [];
	for ( const { folder, recursive } of WORDPRESS_PHP_FOLDERS ) {
		wordPressFiles.push( ...( await listPhpFiles( path.join( sitePath, folder ), recursive ) ) );
	}
	const files = [ ...new Set( [ ...loadedFiles, ...wordPressFiles ] ) ];
	await checkFiles(
		files.map( ( file ) => [ file ] ),
		phpVersion,
		signal
	);
}

/**
 * Has antivirus software scan the files a site on Windows just started from its ZIP, and packs
 * the ones the ZIP lacks for the next start; see `php/packed-files.php`.
 *
 * Antivirus software doesn't look inside the ZIP when PHP opens it, so a file it has learned to
 * recognize since the ZIP was made is caught here. So is a file replaced by one with the same
 * modified time and size, which the start can't tell from the packed one. The ZIP is then
 * replaced, and this resolves to true: the site must restart, to stop running the packed file.
 */
export async function refreshPackedFiles(
	sitePath: string,
	phpVersion: SupportedPHPVersion,
	siteId: string,
	signal: AbortSignal
): Promise< boolean > {
	if ( await isPhpExcludedFromDefender() ) {
		return false;
	}
	const indexPath = getPackedFilesIndexPath( siteId );
	const packed = await readPackedFilesIndex( siteId );
	let outdated: string[] = [];
	if ( packed ) {
		const check = ( files: string[] ) =>
			checkFiles(
				files.map( ( file ) => {
					const [ , ...version ] = packed.files[ file ];
					return [ file, ...version ];
				} ),
				phpVersion,
				signal,
				true
			);
		outdated = await check( Object.keys( packed.files ) );
		if ( outdated.length ) {
			// Another program can hold a file for a moment.
			await setTimeout( 2000, undefined, { signal } );
			outdated = await check( outdated );
		}
		if ( outdated.length ) {
			await fs.promises.rm( indexPath, { force: true } );
		}
	}

	const files = await listLoadedFiles( sitePath, getLoadedFilesListPaths( siteId ).start );
	if (
		! signal.aborted &&
		files.length &&
		( ! packed ||
			outdated.length ||
			( await listFilesToPack( files, packed ) ).length > MAX_UNPACKED_FILES )
	) {
		await runPhp(
			[ ...getDefaultPhpArgs( phpVersion ), PACK_SCRIPT_PATH ],
			JSON.stringify( { site: await fs.promises.realpath( sitePath ), index: indexPath, files } ),
			phpVersion,
			signal,
			true
		);
	}
	return outdated.length > 0 && ! signal.aborted;
}

async function readPackedFilesIndex( siteId: string ): Promise< PackedFilesIndex | undefined > {
	try {
		const indexPath = getPackedFilesIndexPath( siteId );
		const index: PackedFilesIndex = JSON.parse( await fs.promises.readFile( indexPath, 'utf8' ) );
		await fs.promises.access( path.join( path.dirname( indexPath ), index.zip ) );
		return index;
	} catch {
		// The site hasn't been packed yet, or its ZIP was deleted.
		return undefined;
	}
}

// The files the ZIP lacks, or has an older version of.
async function listFilesToPack( files: string[], packed?: PackedFilesIndex ): Promise< string[] > {
	const needed = await Promise.all(
		[ ...new Set( files ) ].map( async ( file ) => {
			const [ , modified, size ] = packed?.files[ file.replace( /\\/g, '/' ) ] ?? [];
			const stat = await fs.promises.stat( file ).catch( () => undefined );
			return stat && ( Math.floor( stat.mtimeMs / 1000 ) !== modified || stat.size !== size );
		} )
	);
	return [ ...new Set( files ) ].filter( ( _file, index ) => needed[ index ] );
}

// Checks the files with several PHP processes at a time; see CHECK_FILES_FROM_STDIN.
async function checkFiles(
	files: ( string | number )[][],
	phpVersion: SupportedPHPVersion,
	signal?: AbortSignal,
	inBackground = false
): Promise< string[] > {
	const processes = inBackground ? BACKGROUND_PHP_PROCESSES : PHP_PROCESSES;
	const found = await Promise.all(
		Array.from( { length: Math.min( processes, files.length ) }, ( _, index ) =>
			runPhp(
				[ '-n', '-r', CHECK_FILES_FROM_STDIN ],
				files
					.filter( ( _file, position ) => position % processes === index )
					.map( ( file ) => JSON.stringify( file ) )
					.join( '\n' ),
				phpVersion,
				signal,
				inBackground
			)
		)
	);
	return found.join( '' ).split( '\n' ).filter( Boolean );
}

/**
 * Deletes a site's ZIP if the last start that used it never finished, so that a ZIP PHP can't
 * run from slows one start instead of failing them all. Resolves to whether this start uses one.
 */
export async function claimPackedFiles( siteId: string ): Promise< boolean > {
	const indexPath = getPackedFilesIndexPath( siteId );
	const claimPath = `${ indexPath }.starting`;
	if ( fs.existsSync( claimPath ) ) {
		await fs.promises.rm( indexPath, { force: true } );
		await fs.promises.rm( claimPath, { force: true } );
	}
	if ( process.platform !== 'win32' || ! ( await readPackedFilesIndex( siteId ) ) ) {
		return false;
	}
	await fs.promises.writeFile( claimPath, '' );
	return true;
}

export async function releasePackedFiles( siteId: string ): Promise< void > {
	await fs.promises.rm( `${ getPackedFilesIndexPath( siteId ) }.starting`, { force: true } );
}

function runPhp(
	args: string[],
	input: string,
	phpVersion: SupportedPHPVersion,
	signal?: AbortSignal,
	inBackground = false
): Promise< string > {
	return new Promise( ( resolve ) => {
		if ( signal?.aborted ) {
			resolve( '' );
			return;
		}
		const php = spawn( getPhpBinaryPath( phpVersion ), args, {
			signal,
			stdio: [ 'pipe', 'pipe', 'ignore' ],
			windowsHide: true,
		} );
		if ( inBackground && php.pid ) {
			try {
				os.setPriority( php.pid, os.constants.priority.PRIORITY_BELOW_NORMAL );
			} catch {
				// It has already exited.
			}
		}
		let output = '';
		php.stdout.setEncoding( 'utf8' ).on( 'data', ( chunk ) => ( output += chunk ) );
		// Nothing depends on this, and a site start reports a PHP that can't run.
		php.on( 'error', () => resolve( '' ) );
		php.on( 'close', () => resolve( output ) );
		php.stdin.on( 'error', () => {} );
		php.stdin.end( input );
	} );
}
