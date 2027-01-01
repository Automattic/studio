import fs from 'fs';
import fsPromises from 'fs/promises';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import os from 'os';
import path from 'path';
import { ARCHIVER_OPTIONS, DEFAULT_PHP_VERSION } from '@studio/common/constants';
import { generateBackupFilename } from '@studio/common/lib/generate-backup-filename';
import { createExportErrorPayload, ExportEvents } from '@studio/common/lib/import-export-events';
import {
	LEGACY_MU_PLUGIN_FILENAMES,
	STUDIO_ERROR_LOG_FILENAME,
	STUDIO_LOADER_MU_PLUGIN_FILENAME,
} from '@studio/common/lib/mu-plugins';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import {
	hasDefaultDbBlock,
	removeDbConstants,
} from '@studio/common/lib/remove-default-db-constants';
import { __, sprintf } from '@wordpress/i18n';
import { Archiver, TarArchive, ZipArchive, type ZipEntryData } from 'archiver';
import { glob } from 'glob';
import { isAlreadyCompressedFile } from 'cli/lib/already-compressed-file';
import { getSiteUrl } from 'cli/lib/cli-config/sites';
import { getWordPressVersionFromInstallation } from 'cli/lib/dependency-management/wordpress';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { LoggerError } from 'cli/logger';
import { ImportExportEventEmitter } from '../../events';
import { exportDatabaseToFile, exportDatabaseToMultipleFiles } from '../export-database';
import { createStagingDirectory } from '../staging-directory';
import { ExportOptions, Exporter, StudioJson, StudioJsonPluginOrTheme } from '../types';
import { validateExportArchive } from '../validate-archive';
import type { ConfigSite } from '@studio/common/lib/config/schema';

const prefixedLegacyMuPluginNames = LEGACY_MU_PLUGIN_FILENAMES.map(
	( name ) => `wp-content/mu-plugins/${ name }`
);

interface ContentFile {
	sourcePath: string;
	name: string;
	required: boolean;
}

function isNotFound( error: unknown ): boolean {
	return ( error as NodeJS.ErrnoException )?.code === 'ENOENT';
}

// Archive entries and skip warnings use forward slashes on every platform.
function toArchiveEntryName( relativePath: string ): string {
	return relativePath.replace( /\\/g, '/' );
}

async function isDanglingSymlink( filePath: string, error: unknown ): Promise< boolean > {
	if ( ! isNotFound( error ) ) return false;
	return ( await fsPromises.lstat( filePath ).catch( () => undefined ) )?.isSymbolicLink() ?? false;
}

export class DefaultExporter extends ImportExportEventEmitter implements Exporter {
	private archiveBuilder!: Archiver;
	private readonly temporaryDirectories: string[] = [];
	private readonly options: ExportOptions;

	isExactPathExcluded( pathToCheck: string ) {
		const PATHS_TO_EXCLUDE = [
			'wp-content/mu-plugins/sqlite-database-integration',
			'wp-content/database',
			'wp-content/db.php',
			'wp-content/debug.log',
			'wp-content/cache',
			`wp-content/${ STUDIO_ERROR_LOG_FILENAME }`,
			...prefixedLegacyMuPluginNames,
			`wp-content/mu-plugins/${ STUDIO_LOADER_MU_PLUGIN_FILENAME }`,
		];
		const normalizedPath = path.normalize( pathToCheck );

		return PATHS_TO_EXCLUDE.some( ( pathToExclude ) => {
			const normalizedPathToExclude = path.normalize( pathToExclude );
			return (
				normalizedPath === normalizedPathToExclude ||
				normalizedPath.startsWith( normalizedPathToExclude + path.sep )
			);
		} );
	}

	// Excludes files inside directories with these names anywhere under the archived path.
	// Expects a path relative to the site root so the site's own location never matches.
	isPathExcludedByPattern( relativePath: string, type: 'file' | 'directory' = 'file' ) {
		const DIRECTORY_NAMES_TO_EXCLUDE = [ '.git', 'node_modules' ];
		const directoryParts = path.normalize( relativePath ).split( path.sep );
		if ( type === 'file' ) {
			directoryParts.pop();
		}

		return directoryParts.some( ( part ) => DIRECTORY_NAMES_TO_EXCLUDE.includes( part ) );
	}

	constructor( options: ExportOptions ) {
		super();
		this.options = options;
	}

	async canHandle(): Promise< boolean > {
		const supportedExtension = [ 'tar.gz', 'tgz', 'zip' ].find( ( ext ) =>
			this.options.backupFile.endsWith( ext )
		);

		if ( ! supportedExtension ) {
			return false;
		}

		const requiredPaths = [
			{ path: 'wp-content', isDir: true },
			{ path: 'wp-includes', isDir: true },
			{ path: 'wp-load.php', isDir: false },
			{ path: 'wp-config.php', isDir: false },
		];

		try {
			for ( const requiredPath of requiredPaths ) {
				const stats = await fsPromises.stat(
					path.join( this.options.site.path, requiredPath.path )
				);
				if ( requiredPath.isDir && ! stats.isDirectory() ) {
					return false;
				}
				if ( ! requiredPath.isDir && ! stats.isFile() ) {
					return false;
				}
			}
			return true;
		} catch ( error ) {
			return false;
		}
	}

	async export(): Promise< void > {
		this.emit( ExportEvents.EXPORT_START );
		let stagingDirectory: string | undefined;
		try {
			const parent = await fsPromises.realpath( path.dirname( this.options.backupFile ) );
			let destination = path.join( parent, path.basename( this.options.backupFile ) );
			const existing = await fsPromises
				.lstat( destination )
				.catch( ( error: NodeJS.ErrnoException ) => {
					if ( error.code === 'ENOENT' ) return undefined;
					throw error;
				} );
			if ( existing?.isSymbolicLink() ) destination = await fsPromises.realpath( destination );
			stagingDirectory = await createStagingDirectory( path.dirname( destination ) );
			const stagedArchive = path.join( stagingDirectory, path.basename( this.options.backupFile ) );
			await this.writeArchive( stagedArchive, destination );
			await validateExportArchive( stagedArchive );
			await fsPromises.rename( stagedArchive, destination );
			this.emit( ExportEvents.BACKUP_CREATE_COMPLETE );
			this.emit( ExportEvents.EXPORT_COMPLETE );
		} catch ( error ) {
			this.emit( ExportEvents.EXPORT_ERROR, createExportErrorPayload( error ) );
			throw error;
		} finally {
			if ( stagingDirectory ) {
				await fsPromises
					.rm( stagingDirectory, { recursive: true, force: true } )
					.catch( ( error ) => console.error( 'Failed to remove staged export:', error ) );
			}
			await this.cleanupTempFiles();
		}
	}

	private async writeArchive( stagedArchive: string, destination: string ): Promise< void > {
		this.archiveBuilder = this.createArchiveBuilder();
		this.setupArchiveListeners();
		const output = fs.createWriteStream( stagedArchive );
		const archiveWritten = pipeline( this.archiveBuilder, output ).catch( ( error ) => {
			throw new LoggerError( __( 'Failed to write export archive' ), error, 'archive' );
		} );
		// The stream can fail while the database or site metadata is still being exported.
		void archiveWritten.catch( () => {} );
		let contentAdded: Promise< void > | undefined;

		try {
			if ( ! this.options.excludeWpConfig ) {
				this.addWpConfig();
			}
			const outputPaths = [ stagedArchive, destination ];
			const contentFiles = await this.collectWpContent(
				path.dirname( stagedArchive ),
				outputPaths
			);
			contentAdded = this.addContentFiles( contentFiles, archiveWritten );
			void contentAdded.catch( () => {} );
			await this.addDatabase();
			const studioJsonPath = await this.createStudioJsonFile();
			this.archiveBuilder.file( studioJsonPath, { name: 'meta.json' } );
			await contentAdded;
			await Promise.all( [ this.archiveBuilder.finalize(), archiveWritten ] );
		} catch ( error ) {
			this.archiveBuilder.abort();
			output.destroy();
			await Promise.allSettled( [ archiveWritten, contentAdded ] );
			throw error;
		}
	}

	private createArchiveBuilder(): Archiver {
		this.emit( ExportEvents.BACKUP_CREATE_START );

		return this.options.backupFile.endsWith( '.zip' )
			? new ZipArchive( ARCHIVER_OPTIONS.zip )
			: new TarArchive( ARCHIVER_OPTIONS.tar );
	}

	private setupArchiveListeners(): void {
		this.archiveBuilder.on( 'warning', ( error ) => {
			this.archiveBuilder.destroy( error );
		} );
		this.archiveBuilder.on( 'progress', ( progress ) => {
			this.emit( ExportEvents.BACKUP_CREATE_PROGRESS, {
				progress,
			} );
		} );
	}

	private addWpConfig(): void {
		const wpConfigPath = path.join( this.options.site.path, 'wp-config.php' );
		if ( fs.existsSync( wpConfigPath ) ) {
			const content = fs.readFileSync( wpConfigPath, 'utf-8' );
			if ( hasDefaultDbBlock( content ) ) {
				const modifiedContent = removeDbConstants( content );
				fs.writeFileSync( wpConfigPath, modifiedContent, 'utf-8' );
			}
			this.archiveBuilder.file( wpConfigPath, {
				name: 'wp-config.php',
			} );
		}
	}

	private async collectWpContent(
		stagingDirectory: string,
		outputPaths: string[]
	): Promise< ContentFile[] > {
		const files: ContentFile[] = [];
		if ( ! this.options.includes.wpContent ) {
			return files;
		}
		this.emit( ExportEvents.WP_CONTENT_EXPORT_START );

		let pathsToArchive = this.options.specificSelectionPaths;
		if ( ! pathsToArchive ) {
			pathsToArchive = fs.readdirSync( path.join( this.options.site.path, 'wp-content' ) );
		}

		if ( Array.isArray( pathsToArchive ) ) {
			for ( const itemPath of pathsToArchive ) {
				const fullPath = path.join( this.options.site.path, 'wp-content', itemPath );
				const archivePath = toArchiveEntryName( path.join( 'wp-content', itemPath ) );

				if (
					this.isExactPathExcluded( archivePath ) ||
					this.options.ignoreFilter?.ignores( archivePath )
				) {
					continue;
				}

				const resolvedPath = await fsPromises.realpath( fullPath ).catch( () => fullPath );
				if ( path.relative( resolvedPath, stagingDirectory ) === '' ) {
					continue;
				}
				let stat: fs.Stats;
				try {
					stat = await fsPromises.stat( fullPath );
				} catch ( error ) {
					if ( ! ( await isDanglingSymlink( fullPath, error ) ) ) {
						if ( this.options.specificSelectionPaths ) throw error;
						await this.assertVanished( error );
					}
					console.warn( `Skipping ${ archivePath }: ${ error }` );
					continue;
				}
				if ( stat.isDirectory() ) {
					files.push( ...( await this.collectDirectory( fullPath, archivePath, outputPaths ) ) );
				} else {
					if (
						outputPaths.some(
							( outputPath ) => path.relative( resolvedPath, outputPath ) === ''
						) ||
						this.isExactPathExcluded( archivePath ) ||
						this.options.ignoreFilter?.ignores( archivePath )
					) {
						continue;
					}
					files.push( {
						sourcePath: fullPath,
						name: archivePath,
						required: Boolean( this.options.specificSelectionPaths ),
					} );
				}
			}
		}

		this.emit( ExportEvents.WP_CONTENT_EXPORT_COMPLETE );
		return files;
	}

	// A running site creates and deletes files all the time, so one that is gone is skipped. When
	// wp-content is gone too, the site itself was moved or its drive disconnected.
	private async assertVanished( error: unknown ): Promise< void > {
		if ( ! isNotFound( error ) ) throw error;
		await fsPromises.access( path.join( this.options.site.path, 'wp-content' ) );
	}

	// `Archiver.file()` opens a file only after it wrote the entry's header, when a missing file can
	// no longer be skipped. Each file is opened here first, one at a time to avoid EMFILE errors.
	private async addContentFiles(
		files: ContentFile[],
		archiveWritten: Promise< void >
	): Promise< void > {
		const isZip = this.options.backupFile.endsWith( '.zip' );
		for ( const { sourcePath, name, required } of files ) {
			let handle: fsPromises.FileHandle;
			try {
				handle = await fsPromises.open( sourcePath );
			} catch ( error ) {
				if ( required ) throw error;
				await this.assertVanished( error );
				console.warn( `Skipping ${ name }: ${ error }` );
				continue;
			}
			const source = handle.createReadStream();
			try {
				const closed = once( source, 'close' );
				const entry: ZipEntryData = {
					name,
					stats: await handle.stat(),
					// Zip stores media and archives as they are; the tar.gz stream compresses everything as a whole.
					store: isZip && isAlreadyCompressedFile( name ),
				};
				this.archiveBuilder.append( source, entry );
				await Promise.race( [ closed, archiveWritten ] );
			} finally {
				source.destroy();
			}
		}
	}

	// `Archiver.directory()` does not follow symlinks, so we glob the directory
	// ourselves to support symlinked plugins/themes. Resolving each file with
	// realpath also lets us recognize the export's own output behind a symlink.
	private async collectDirectory(
		dirPath: string,
		archivePath: string,
		outputPaths: string[]
	): Promise< ContentFile[] > {
		const files: ContentFile[] = [];
		const relativePaths = await glob( '**/*', {
			cwd: dirPath,
			dot: true,
			follow: true,
			nodir: true,
			// Keep entry names forward-slashed on Windows
			posix: true,
		} );

		for ( const relativePath of relativePaths ) {
			const entryPathRelativeToArchiveRoot = path.posix.join(
				toArchiveEntryName( archivePath ),
				relativePath
			);
			const fullEntryPathOnDisk = path.join(
				this.options.site.path,
				...entryPathRelativeToArchiveRoot.split( '/' )
			);
			if (
				this.isExactPathExcluded( entryPathRelativeToArchiveRoot ) ||
				this.isPathExcludedByPattern( entryPathRelativeToArchiveRoot ) ||
				this.options.ignoreFilter?.ignores( entryPathRelativeToArchiveRoot )
			) {
				continue;
			}
			let resolvedPath: string;
			try {
				resolvedPath = fs.realpathSync.native( fullEntryPathOnDisk );
			} catch ( error ) {
				if ( ! ( await isDanglingSymlink( fullEntryPathOnDisk, error ) ) ) {
					await this.assertVanished( error );
				}
				console.warn( `Skipping ${ entryPathRelativeToArchiveRoot }: ${ error }` );
				continue;
			}
			// The destination may be inside wp-content, including through a symlink.
			if (
				outputPaths.some( ( outputPath ) => path.relative( resolvedPath, outputPath ) === '' )
			) {
				continue;
			}
			files.push( {
				sourcePath: resolvedPath,
				name: entryPathRelativeToArchiveRoot,
				required: false,
			} );
		}
		return files;
	}

	private async addDatabase(): Promise< void > {
		if ( ! this.options.includes.database ) {
			return;
		}

		this.emit( ExportEvents.DATABASE_EXPORT_START );
		const tmpFolder = await this.createTemporaryDirectory( 'studio_export' );

		if ( this.options.splitDatabaseDumpByTable ) {
			const sqlFiles = await exportDatabaseToMultipleFiles( this.options.site, tmpFolder );
			sqlFiles.forEach( ( file ) =>
				this.archiveBuilder.file( file, { name: `sql/${ path.basename( file ) }` } )
			);
		} else {
			const fileName = `${ generateBackupFilename( 'db-export' ) }.sql`;
			const sqlDumpPath = path.join( tmpFolder, fileName );
			await exportDatabaseToFile( this.options.site, sqlDumpPath );
			this.archiveBuilder.file( sqlDumpPath, { name: `sql/${ fileName }` } );
		}

		this.emit( ExportEvents.DATABASE_EXPORT_COMPLETE );
	}

	private async createTemporaryDirectory( prefix: string ): Promise< string > {
		const directory = await fsPromises.mkdtemp( path.join( os.tmpdir(), prefix ) );
		this.temporaryDirectories.push( directory );
		return directory;
	}

	private async cleanupTempFiles(): Promise< void > {
		for ( const directory of this.temporaryDirectories.splice( 0 ) ) {
			await fsPromises
				.rm( directory, { recursive: true, force: true } )
				.catch( ( error ) => console.error( 'Failed to remove temporary export files:', error ) );
		}
	}

	private async createStudioJsonFile(): Promise< string > {
		const wpVersion = await getWordPressVersionFromInstallation( this.options.site.path );
		const studioJson: StudioJson = {
			siteUrl: getSiteUrl( this.options.site ),
			phpVersion: this.options.phpVersion,
			wordpressVersion: wpVersion ? wpVersion : '',
			plugins: [],
			themes: [],
		};

		const { plugins, themes } = await this.getSitePluginsAndThemes( this.options.site );

		studioJson.plugins = this.options.ignoreFilter
			? plugins.filter(
					( p: StudioJsonPluginOrTheme ) =>
						! this.options.ignoreFilter!.ignores( `wp-content/plugins/${ p.name }` )
			  )
			: plugins;
		studioJson.themes = this.options.ignoreFilter
			? themes.filter(
					( t: StudioJsonPluginOrTheme ) =>
						! this.options.ignoreFilter!.ignores( `wp-content/themes/${ t.name }` )
			  )
			: themes;

		const tempDir = await this.createTemporaryDirectory( 'studio-export-' );
		const studioJsonPath = path.join( tempDir, 'meta.json' );
		await fsPromises.writeFile( studioJsonPath, JSON.stringify( studioJson, null, 2 ) );
		return studioJsonPath;
	}

	// One WP-CLI process for both lists: WordPress boots once, and two processes
	// don't open the site's database at the same time.
	private async getSitePluginsAndThemes( site: ConfigSite ) {
		const listOptions = "array( 'return' => true, 'launch' => false, 'parse' => 'json' )";
		await using command = await runWpCliCommand(
			site,
			[
				'eval',
				`echo json_encode( array(
					'plugins' => WP_CLI::runcommand( 'plugin list --status=active,inactive --fields=name,status,version --format=json', ${ listOptions } ),
					'themes' => WP_CLI::runcommand( 'theme list --fields=name,status,version --format=json', ${ listOptions } ),
				) );`,
				'--skip-plugins',
				'--skip-themes',
			],
			{ phpVersion: DEFAULT_PHP_VERSION }
		);

		const exitCode = await command.response.exitCode;
		const stderr = await command.response.stderrText;
		const stdout = await command.response.stdoutText;

		if ( exitCode !== 0 ) {
			throw new LoggerError(
				sprintf( __( 'Failed to get site plugins and themes: %s' ), stderr ),
				undefined,
				'site_meta'
			);
		}

		try {
			const { plugins, themes } = parseJsonFromPhpOutput< {
				plugins: StudioJsonPluginOrTheme[];
				themes: StudioJsonPluginOrTheme[];
			} >( stdout );
			if ( ! Array.isArray( plugins ) || ! Array.isArray( themes ) ) {
				throw new Error( 'Unexpected output' );
			}
			return { plugins, themes };
		} catch ( error ) {
			console.error(
				sprintf(
					__( 'Could not parse the plugins and themes list. The WP CLI output: %s' ),
					stderr || stdout
				)
			);

			throw new LoggerError(
				__(
					'Could not parse information about installed plugins and themes to create meta.json file.'
				),
				undefined,
				'site_meta'
			);
		}
	}
}
