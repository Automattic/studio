import fs from 'fs';
import path from 'path';
import { readConfig } from '@studio/common/lib/config/store';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import { getSiteUrl } from 'cli/lib/cli-config/sites';
import { liberateWebsite, type LiberatedWebsite } from 'cli/lib/data-liberation-client';
import { resolveStaticSiteImporterPlugin } from 'cli/lib/import-runtime';
import { isSqliteIntegrationAvailable } from 'cli/lib/sqlite-integration';
import {
	STATIC_SITE_IMPORT_PROGRESS_INTERVAL_MS,
	stagedUrlImport,
	staticSiteImportSourcePath,
} from 'cli/lib/static-site-import/run';
import {
	importerBlueprint,
	isUrl,
	type StaticSiteImportBlueprint,
	type StaticSiteImporterPlugin,
	type StaticSiteImportPlan,
} from 'cli/lib/static-site-import/source';
import { Logger, LoggerError } from 'cli/logger';

const PARTIAL_CAPTURE_REPORTED_ROUTES = 10;

export type PreparedSourceImport = {
	blueprint: StaticSiteImportBlueprint;
	liberationOutputDir?: string;
	compareCommand?: ( siteUrl: string ) => string;
	capturedPartially: boolean;
};

// A partial capture still imports, so the routes it dropped have to stay discoverable after
// the terminal output is gone: the message names each one, and the caller keeps the capture
// instead of deleting it with the rest of the source.
function partialCaptureWarning( liberated: LiberatedWebsite ): string {
	const { missingRoutes } = liberated;
	const lines = [
		sprintf(
			/* translators: 1: dropped route count, 2: discovered route count */
			__(
				'Data Liberation could not capture %1$d of %2$d routes. They are missing from the imported site:'
			),
			missingRoutes.length,
			liberated.routesDiscovered
		),
		...missingRoutes
			.slice( 0, PARTIAL_CAPTURE_REPORTED_ROUTES )
			.map( ( route ) =>
				route.reason ? `  - ${ route.url }: ${ route.reason }` : `  - ${ route.url }`
			),
	];
	const unlisted = missingRoutes.length - PARTIAL_CAPTURE_REPORTED_ROUTES;
	if ( unlisted > 0 ) {
		/* translators: %d: number of failed routes not listed individually */
		lines.push( sprintf( __( '  …and %d more.' ), unlisted ) );
	}
	lines.push(
		sprintf(
			/* translators: %s: path to the retained capture */
			__( 'The capture was kept for review: %s' ),
			liberated.captureRoot
		)
	);
	return lines.join( '\n' );
}

/**
 * Turn a `--from` source into the blueprint that imports it. A URL is first captured with the
 * newest Data Liberation release into the sibling `<site>-source` directory; every source is
 * then imported with the newest Static Site Importer release unless an importer is given.
 * `siteTitle` is the name the user gave; without one, Static Site Importer titles the site.
 */
export async function prepareSourceImport(
	source: string,
	sitePath: string,
	siteTitle: string | undefined,
	logger: Logger< LoggerAction >,
	options: {
		staticSiteImporter?: StaticSiteImporterPlugin;
		liberate?: typeof liberateWebsite;
	} = {}
): Promise< PreparedSourceImport > {
	const importer = async () =>
		options.staticSiteImporter ?? { path: ( await resolveStaticSiteImporterPlugin() ).path };
	if ( ! isUrl( source ) ) {
		if ( ! fs.existsSync( source ) ) {
			throw new LoggerError( sprintf( __( 'Import source not found: %s' ), source ) );
		}
		return {
			blueprint: importerBlueprint( await importer(), { source, sourcePath: source, siteTitle } ),
			capturedPartially: false,
		};
	}
	if ( stagedUrlImport( sitePath, source ) ) {
		// Re-running the command after a failed import resumes it from the source staged in the
		// site, so the source is not captured again.
		logger.reportSuccess( __( 'Resuming the staged import; the source is not captured again' ) );
		return {
			blueprint: importerBlueprint( await importer(), {
				source,
				sourcePath: staticSiteImportSourcePath( sitePath ),
				siteTitle,
			} ),
			capturedPartially: false,
		};
	}
	if ( ! ( await isSqliteIntegrationAvailable() ) ) {
		throw new LoggerError(
			__(
				'Cannot set up WordPress. Bundled SQLite integration files not found. Please reinstall Studio.'
			)
		);
	}
	const captureDir = path.join( path.dirname( sitePath ), `${ path.basename( sitePath ) }-source` );
	let lastProgressAt = 0;
	logger.reportStart(
		LoggerAction.IMPORT_SITE,
		__( 'Preparing source website with Data Liberation…' )
	);
	let liberated: LiberatedWebsite;
	try {
		liberated = await ( options.liberate ?? liberateWebsite )( source, captureDir, {
			onProgress: ( message ) => {
				const now = Date.now();
				if ( now - lastProgressAt >= STATIC_SITE_IMPORT_PROGRESS_INTERVAL_MS ) {
					lastProgressAt = now;
					logger.reportProgress( message );
				}
			},
		} );
	} catch ( error ) {
		throw new LoggerError(
			__( 'Data Liberation could not capture the source website' ),
			error,
			'capture'
		);
	}
	const capturedPartially = liberated.missingRoutes.length > 0;
	if ( capturedPartially ) {
		logger.reportWarning( partialCaptureWarning( liberated ) );
	}
	logger.reportSuccess( __( 'Source website prepared' ) );
	return {
		blueprint: importerBlueprint( await importer(), {
			source,
			sourcePath: liberated.captureRoot,
			siteTitle,
		} ),
		liberationOutputDir: captureDir,
		compareCommand: liberated.compareCommand,
		capturedPartially,
	};
}

export async function completeSourceImport(
	prepared: PreparedSourceImport,
	sitePath: string,
	{ keepSource, json }: { keepSource: boolean; json?: boolean }
): Promise< void > {
	if ( prepared.liberationOutputDir && ! keepSource && ! prepared.capturedPartially ) {
		await fs.promises
			.rm( prepared.liberationOutputDir, { recursive: true, force: true } )
			.catch( () => {} );
	} else if ( prepared.compareCommand && ! json ) {
		const site = ( await readConfig() ).sites.find( ( candidate ) => candidate.path === sitePath );
		if ( site ) {
			console.log(
				sprintf(
					/* translators: %s: command that compares the new site with the original site */
					__( 'Compare the new site with the original, page by page:\n  %s' ),
					prepared.compareCommand( getSiteUrl( site ) )
				)
			);
		}
	}
}

export async function removeStaticSiteImportBundle( plan?: StaticSiteImportPlan ): Promise< void > {
	if ( plan?.bundlePath ) {
		await fs.promises.rm( plan.bundlePath, { recursive: true, force: true } ).catch( () => {} );
	}
}
