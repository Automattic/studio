import fs from 'fs';
import os from 'os';
import path from 'path';
import { type TracksSiteCreateSource } from '@studio/common/lib/record-tracks-event';
import type { BlueprintV1Declaration } from '@wp-playground/blueprints';

// Without an explicit importer, `--from` installs the newest Static Site Importer release (see
// `cli/lib/import-runtime`), which vendors the matching Blocks Engine. To run an unreleased build, pass a paired zip
// from the importer's `npm run build:dev-package` to `--static-site-importer-path`.
export const SSI_PLUGIN_SLUG = 'static-site-importer';
const DATA_LIBERATION_CAPTURE_RECEIPT_SCHEMA = 'blocks-engine-capture/capture-receipt/v1';

export type StaticSiteImporterPlugin = string | { path: string };

/**
 * The import a create-from-source Blueprint carries, run once the importer is installed:
 * `wp static-site-importer import <path>` on `sourcePath`, staged into the site.
 */
export type StaticSiteImportPlan = {
	/** The `--from` source, a URL or a local path; an unfinished import of it resumes. */
	source: string;
	/** The local file or directory Static Site Importer imports. */
	sourcePath: string;
	/** The site title the user chose; without one, Static Site Importer works it out. */
	siteTitle?: string;
	/** The capture a URL source was captured into, for the compare command. */
	captureRoot?: string;
	bundlePath?: string;
};

export type StaticSiteImportBlueprint = {
	contents: BlueprintV1Declaration;
	uri: string;
	staticSiteImport: StaticSiteImportPlan;
};

export function isUrl( value: string ): boolean {
	return value.startsWith( 'http://' ) || value.startsWith( 'https://' );
}

function isDataLiberationCaptureRoot( directory: string ): boolean {
	try {
		const receipt = JSON.parse(
			fs.readFileSync( path.join( directory, 'capture-receipt.json' ), 'utf-8' )
		) as { schema?: unknown };
		return receipt.schema === DATA_LIBERATION_CAPTURE_RECEIPT_SCHEMA;
	} catch {
		return false;
	}
}

// Which bucket a `--from` source falls into, sent as `source` on `studio_site_created`: a URL is
// captured live, a capture root is an already-captured website, everything else is a plain
// local source.
export function classifySourceImport( source: string ): TracksSiteCreateSource {
	if ( isUrl( source ) ) {
		return 'url';
	}
	if ( isDataLiberationCaptureRoot( source ) ) {
		return 'capture';
	}
	return 'directory';
}

export function importerBlueprint(
	staticSiteImporterPlugin: StaticSiteImporterPlugin,
	staticSiteImport: Omit< StaticSiteImportPlan, 'bundlePath' >
): StaticSiteImportBlueprint {
	const tempDir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-blueprint-' ) );
	const blueprintPath = path.join( tempDir, 'blueprint.json' );
	const pluginData =
		typeof staticSiteImporterPlugin === 'string'
			? { resource: 'url' as const, url: staticSiteImporterPlugin }
			: { resource: 'bundled' as const, path: `${ SSI_PLUGIN_SLUG }.zip` };
	const blueprint: BlueprintV1Declaration = {
		landingPage: '/',
		features: { networking: true },
		steps: [
			{
				step: 'installPlugin',
				pluginData,
				options: { activate: true, targetFolderName: SSI_PLUGIN_SLUG },
			},
		],
	};

	try {
		if ( typeof staticSiteImporterPlugin !== 'string' ) {
			fs.copyFileSync(
				staticSiteImporterPlugin.path,
				path.join( tempDir, `${ SSI_PLUGIN_SLUG }.zip` )
			);
		}
		fs.writeFileSync( blueprintPath, `${ JSON.stringify( blueprint, null, 2 ) }\n` );
	} catch ( error ) {
		fs.rmSync( tempDir, { recursive: true, force: true } );
		throw error;
	}
	return {
		contents: blueprint,
		uri: blueprintPath,
		staticSiteImport: { ...staticSiteImport, bundlePath: tempDir },
	};
}
