import { once } from 'events';
import fs from 'fs';
import path from 'path';
import { createDeployIgnoreFilter } from '@studio/common/lib/deploy-ignore';
import { STUDIO_LOADER_MU_PLUGIN_FILENAME } from '@studio/common/lib/mu-plugins';
import { __ } from '@wordpress/i18n';
import { ZipArchive, type ZipEntryData } from 'archiver';
import { glob } from 'glob';
import { readActiveThemes } from 'cli/lib/active-themes';
import { isAlreadyCompressedFile } from 'cli/lib/already-compressed-file';
import { isHostManagedPullFile } from 'cli/lib/pull/pull-session';
import { STUDIO_PLUGIN_ARCHIVE_FOLDER } from 'cli/lib/studio-plugin';
import { LoggerError } from 'cli/logger';

const ZIP_COMPRESSION_LEVEL = 9;
const STUDIO_LOADER_ARCHIVE_PATH = `wp-content/mu-plugins/${ STUDIO_LOADER_MU_PLUGIN_FILENAME }`;

// Plugins WordPress.com provides on every Atomic site. Their folders are left out of WordPress.com
// preview archives: WordPress.com's importer keeps its own managed copy and ignores uploaded ones
// (wpcomsh skips any uploaded plugin directory that `/wordpress/plugins/<slug>/latest` covers),
// and activation lives in the database, so the plugin stays active on the preview.
const WORDPRESS_COM_PROVIDED_PLUGINS = new Set( [
	'jetpack',
	'akismet',
	'gutenberg',
	'classic-editor',
	'crowdsignal-forms',
	'gravatar-enhanced',
	'layout-grid',
	'page-optimize',
	'polldaddy',
] );

export type ArchiveEntry = {
	// Path inside the archive, e.g. `wp-content/plugins/my-plugin/my-plugin.php`.
	name: string;
	// Real path of the file to read, with symlinks resolved.
	sourcePath: string;
};

export type PreviewArchiveOptions = {
	// Whether the archive goes to a WordPress.com preview, which already has WordPress.com's
	// managed plugins and themes. Without it, every file the site runs is listed.
	onWpcom: boolean;
	// Files written into the archive in place of the site's, such as WordPress Studio's plugin.
	extraFiles?: ArchiveEntry[];
};

/**
 * Lists the files a site's preview archive holds. Inactive themes are left out: they don't change
 * what the preview shows, and the stock default themes alone are most of a small site's archive.
 * For a WordPress.com preview, files a pulled site links from its host's managed tree are left out
 * too, as are plugins WordPress.com provides: the WordPress.com site has them.
 */
export async function listArchiveEntries(
	siteFolder: string,
	{ onWpcom, extraFiles = [] }: PreviewArchiveOptions
): Promise< ArchiveEntry[] > {
	// A replaced SQLite database takes its journal files with it.
	const replaced = new Set(
		extraFiles.flatMap( ( { name } ) => [ name, `${ name }-wal`, `${ name }-shm` ] )
	);
	const deployIgnore = await createDeployIgnoreFilter( siteFolder );
	const activeThemes = await readActiveThemes( siteFolder );
	// Files inside a theme folder (not `themes/index.php`) that belong to no active theme.
	const isInactiveTheme = ( relativePath: string ) =>
		!! activeThemes &&
		/^themes\/[^/]+\//.test( relativePath ) &&
		! [ ...activeThemes ].some( ( theme ) => relativePath.startsWith( `themes/${ theme }/` ) );
	// Files inside a WordPress.com-provided plugin's folder (not `plugins/index.php`).
	const isWordPressComProvidedPlugin = ( relativePath: string ) => {
		const match = relativePath.match( /^plugins\/([^/]+)\// );
		return match !== null && WORDPRESS_COM_PROVIDED_PLUGINS.has( match[ 1 ] );
	};

	// `archiver.directory()` does not follow symlinks, so we enumerate the files
	// with glob ourselves to support symlinked plugins/themes. See
	// https://github.com/archiverjs/node-archiver/pull/810
	const wpContentPath = path.join( siteFolder, 'wp-content' );
	const relativePaths = await glob( '**/*', {
		cwd: wpContentPath,
		dot: true,
		follow: true,
		nodir: true,
		// Keep entry names forward-slashed on Windows
		posix: true,
	} );

	const entries: ArchiveEntry[] = [];
	for ( const relativePath of relativePaths ) {
		const name = `wp-content/${ relativePath }`;
		if (
			name === STUDIO_LOADER_ARCHIVE_PATH ||
			name.startsWith( STUDIO_PLUGIN_ARCHIVE_FOLDER ) ||
			replaced.has( name ) ||
			deployIgnore.ignores( name ) ||
			isInactiveTheme( relativePath ) ||
			( onWpcom && isWordPressComProvidedPlugin( relativePath ) )
		) {
			continue;
		}
		// If the source path is a symlink, `Archiver.file()` appends a symlink to
		// the archive instead of the target file. We don't want this. By calling
		// realpath first, we ensure the source file data is always appended. This
		// is preferable to passing readable streams to `Archiver.append()`, which
		// can lead to EMFILE errors.
		try {
			const sourcePath = fs.realpathSync( path.join( wpContentPath, relativePath ) );
			if ( ! onWpcom || ! isHostManagedPullFile( siteFolder, sourcePath ) ) {
				entries.push( { name, sourcePath } );
			}
		} catch ( error ) {
			// Dangling symlink. Skip it rather than aborting the whole archive.
			console.warn( `Skipping ${ name }: ${ error }` );
		}
	}

	const wpConfigPath = path.join( siteFolder, 'wp-config.php' );
	if ( fs.existsSync( wpConfigPath ) ) {
		entries.push( { name: 'wp-config.php', sourcePath: wpConfigPath } );
	}
	entries.push( ...extraFiles );
	return entries;
}

/**
 * Total size of the files a site's preview archive holds, before compression. The size limit
 * applies to this, so files the archive leaves out don't count against it.
 */
export async function getArchiveContentSize(
	siteFolder: string,
	options: PreviewArchiveOptions
): Promise< number > {
	const entries = await listArchiveEntries( siteFolder, options );
	let total = 0;
	for ( const entry of entries ) {
		try {
			total += fs.statSync( entry.sourcePath ).size;
		} catch ( error ) {
			if ( ! isGoneOrLocked( error ) ) {
				throw error;
			}
		}
	}
	return total;
}

// A listed file can disappear before it is read (SQLite removes `.ht.sqlite-wal` and
// `.ht.sqlite-shm` at checkpoints) or be locked by another process on Windows.
function isGoneOrLocked( error: unknown ): boolean {
	const code = ( error as NodeJS.ErrnoException | null )?.code;
	return code === 'ENOENT' || code === 'EBUSY' || code === 'EPERM';
}

/** Archives a site for a preview; see `listArchiveEntries` for what it holds. */
export async function archiveSiteContent(
	siteFolder: string,
	archivePath: string,
	options: PreviewArchiveOptions
): Promise< ZipArchive > {
	const entries = await listArchiveEntries( siteFolder, options );

	return new Promise( ( resolve, reject ) => {
		const output = fs.createWriteStream( archivePath );
		const archiveBuilder = new ZipArchive( {
			zlib: { level: ZIP_COMPRESSION_LEVEL },
		} );

		output.on( 'close', () => {
			resolve( archiveBuilder );
		} );
		// Without a listener, a failed write (missing folder, no permission, full disk) is thrown
		// as an uncaught exception and the promise never settles.
		output.on( 'error', ( error: Error ) => {
			reject( new LoggerError( __( 'Failed to create archive' ), error ) );
		} );
		archiveBuilder.on( 'error', ( error: Error ) => {
			reject( new LoggerError( __( 'Failed to create archive' ), error ) );
		} );

		archiveBuilder.pipe( output );

		// Each file is opened just before it is appended, and the next one only once it is written:
		// `archiver.file()` stats every file up front and opens it much later, so a file removed in
		// between fails the whole archive. An open file stays readable after it is removed.
		const appendEntries = async () => {
			for ( const { name, sourcePath } of entries ) {
				let fd: number;
				let stats: fs.Stats;
				try {
					fd = fs.openSync( sourcePath, 'r' );
				} catch ( error ) {
					if ( ! isGoneOrLocked( error ) ) {
						throw error;
					}
					console.warn( `Skipping ${ name }: ${ error }` );
					continue;
				}
				try {
					stats = fs.fstatSync( fd );
				} catch ( error ) {
					fs.closeSync( fd );
					throw error;
				}
				const entry: ZipEntryData = { name, stats, store: isAlreadyCompressedFile( name ) };
				const appended = once( archiveBuilder, 'entry' );
				archiveBuilder.append( fs.createReadStream( sourcePath, { fd } ), entry );
				await appended;
			}
			await archiveBuilder.finalize();
		};

		appendEntries().catch( reject );
	} );
}

export async function cleanup( archivePath: string ): Promise< void > {
	// Wrap the cleanup logic in a setTimeout to avoid race conditions
	return new Promise( ( resolve ) => {
		setTimeout( () => {
			if ( fs.existsSync( archivePath ) ) {
				fs.unlinkSync( archivePath );
			}
			resolve();
		}, 0 );
	} );
}
