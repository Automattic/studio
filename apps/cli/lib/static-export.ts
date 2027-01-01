import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { extractZip } from '@studio/common/lib/extract-zip';
import { __, sprintf } from '@wordpress/i18n';
import {
	getBundledSimplyStaticZipPath,
	getBundledStaticExportScriptPath,
} from 'cli/lib/dependency-management/paths';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { onCancel } from 'cli/lib/sync-activity';
import { LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

// Staged inside the site folder, next to the site WP-CLI loads: the driver, the plugin, the
// database copy and the output. One per export, removed afterwards.
const STAGING_PREFIX = '.studio-static-export-';
const DATABASE_FILE = '.ht.sqlite';

export type StaticExportOptions = {
	site: ConfigSite;
	// URL the running site is served on. Pages are crawled from it.
	sourceUrl: string;
	outputDir: string;
	// Absolute URL the export will be hosted at. Without it, links are root-relative.
	destinationUrl?: string;
	// Replace a non-empty output directory instead of refusing to write to it.
	overwrite?: boolean;
	onProgress?: ( message: string ) => void;
};

export async function exportStaticSite( {
	site,
	sourceUrl,
	outputDir,
	destinationUrl,
	overwrite = false,
	onProgress,
}: StaticExportOptions ): Promise< { skippedUrls: string[] } > {
	if ( isSameOrInside( outputDir, site.path ) || isSameOrInside( site.path, outputDir ) ) {
		throw new LoggerError(
			__( 'The output directory cannot be inside the site folder or contain it.' ),
			undefined,
			'static_export_output_overlaps_site'
		);
	}

	const existing = await fs.promises.readdir( outputDir ).catch( () => [] );
	if ( existing.length && ! overwrite ) {
		throw new LoggerError(
			sprintf( __( 'The output directory %s is not empty.' ), outputDir ),
			undefined,
			'static_export_output_not_empty'
		);
	}

	const stagingDir = await fs.promises.mkdtemp( path.join( site.path, STAGING_PREFIX ) );
	const removeStaging = () => fs.promises.rm( stagingDir, { recursive: true, force: true } );
	const forgetStaging = onCancel( removeStaging );

	try {
		await snapshotDatabase( site.path, path.join( stagingDir, DATABASE_FILE ) );
		// The zip holds a single `simply-static/` folder.
		await extractZip( getBundledSimplyStaticZipPath(), stagingDir );
		await fs.promises.copyFile(
			getBundledStaticExportScriptPath(),
			path.join( stagingDir, 'static-export.php' )
		);
		await fs.promises.writeFile(
			path.join( stagingDir, 'config.json' ),
			JSON.stringify( { sourceUrl, destinationUrl, databaseFile: DATABASE_FILE } )
		);

		await using command = await runWpCliCommand( site, [
			'--no-color',
			`--require=${ path.basename( stagingDir ) }/static-export.php`,
			// A copy the site has installed itself would redeclare the bundled one's functions.
			'--skip-plugins=simply-static',
			'studio-static-export',
		] );

		const stderr = command.response.stderrText;
		for await ( const line of readline.createInterface( { input: command.response.stdout } ) ) {
			if ( line.trim() ) {
				onProgress?.( line.trim() );
			}
		}

		if ( ( await command.response.exitCode ) !== 0 ) {
			throw new LoggerError(
				sprintf( __( 'Static export failed: %s' ), ( await stderr ).trim() ),
				undefined,
				'static_export'
			);
		}

		await deliverExport( path.join( stagingDir, 'output' ), outputDir, overwrite );

		// URLs of the pages and files the driver could not export.
		const skippedUrls: string[] = await fs.promises
			.readFile( path.join( stagingDir, 'skipped.json' ), 'utf8' )
			.then( JSON.parse )
			.catch( () => [] );
		return { skippedUrls };
	} finally {
		forgetStaging();
		await removeStaging();
	}
}

// Moving a relative symlink can change its target. A hard link would keep the exported
// file tied to the original. Keep copy semantics for those and other unusual entries.
async function canMoveExport( directory: string ): Promise< boolean > {
	if ( ! ( await fs.promises.lstat( directory ) ).isDirectory() ) {
		return false;
	}
	const entries = await fs.promises.readdir( directory, { recursive: true, withFileTypes: true } );
	const batchSize = 64;
	for ( let i = 0; i < entries.length; i += batchSize ) {
		const batch = entries.slice( i, i + batchSize );
		const stats = await Promise.all(
			batch.map( ( entry ) => fs.promises.lstat( path.join( entry.parentPath, entry.name ) ) )
		);
		if (
			stats.some( ( stat ) => ! stat.isDirectory() && ! ( stat.isFile() && stat.nlink === 1 ) )
		) {
			return false;
		}
	}
	return true;
}

async function deliverExport(
	source: string,
	destination: string,
	overwrite: boolean
): Promise< void > {
	const move = await canMoveExport( source );
	if ( overwrite ) {
		await fs.promises.rm( destination, { recursive: true, force: true } );
	} else {
		// Don't delete files that appeared while the site was being crawled.
		try {
			await fs.promises.rmdir( destination );
		} catch ( error ) {
			if ( ( error as NodeJS.ErrnoException ).code !== 'ENOENT' ) {
				throw error;
			}
		}
	}
	await fs.promises.mkdir( path.dirname( destination ), { recursive: true } );
	if ( move ) {
		try {
			await fs.promises.rename( source, destination );
			return;
		} catch ( error ) {
			// The output may live on another drive or be open in another program on Windows.
			const { code } = error as NodeJS.ErrnoException;
			if ( code !== 'EXDEV' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY' ) {
				throw error;
			}
		}
	}
	await fs.promises.cp( source, destination, {
		recursive: true,
		force: false,
		errorOnExist: true,
	} );
}

function isSameOrInside( child: string, parent: string ): boolean {
	const relative = path.relative( path.resolve( parent ), path.resolve( child ) );
	return ! relative.startsWith( '..' ) && ! path.isAbsolute( relative );
}

// Simply Static keeps its settings and crawl state in the database. A consistent snapshot
// (the site may be serving requests, possibly in WAL mode) keeps those writes out of the site.
async function snapshotDatabase( sitePath: string, destination: string ): Promise< void > {
	const { DatabaseSync } = await import( 'node:sqlite' );
	const source = new DatabaseSync( path.join( sitePath, 'wp-content', 'database', DATABASE_FILE ), {
		readOnly: true,
	} );
	try {
		source.prepare( 'VACUUM INTO ?' ).run( destination );
	} finally {
		source.close();
	}
	const copy = new DatabaseSync( destination );
	try {
		copy.exec( 'PRAGMA journal_mode = DELETE' );
	} finally {
		copy.close();
	}
}
