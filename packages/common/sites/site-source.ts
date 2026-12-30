import fs from 'node:fs/promises';
import path from 'node:path';
import { readBlueprintPreview } from '@studio/blueprints/node';
import { __ } from '@wordpress/i18n';
import { isSupportedBackupFilename } from '@studio/common/lib/backup-files';
import { isEmptyDir, isWordPressDirectory } from '@studio/common/lib/fs-utils';
import { readBlueprintSource } from './blueprint-source';

export interface SiteSourceFile {
	path: string;
	name: string;
}

// A folder of static HTML that `studio site create --from` can import. The top level is enough.
async function hasHtmlFile( directory: string ): Promise< boolean > {
	const entries = await fs.readdir( directory, { withFileTypes: true } );
	return entries.some( ( entry ) => entry.isFile() && /\.html?$/i.test( entry.name ) );
}

export async function readSiteSource( sourcePath: string ) {
	const stats = await fs.stat( sourcePath );
	const base = { path: sourcePath, name: path.basename( sourcePath ) };
	if ( stats.isDirectory() && isWordPressDirectory( sourcePath ) ) {
		return { ...base, isEmpty: false, isWordPress: true };
	}
	const extension = path.extname( sourcePath ).toLowerCase();
	if ( stats.isDirectory() || extension === '.json' || extension === '.zip' ) {
		const blueprint = stats.isDirectory()
			? await readBlueprintSource( sourcePath )
			: await readBlueprintPreview( sourcePath );
		if ( blueprint ) return { ...base, blueprint, isEmpty: false, isWordPress: false };
	}
	if ( stats.isDirectory() ) {
		const isEmpty = await isEmptyDir( sourcePath );
		if ( ! isEmpty && ( await hasHtmlFile( sourcePath ) ) ) {
			return { ...base, isEmpty, isWordPress: false, isStaticSite: true };
		}
		return { ...base, isEmpty, isWordPress: false };
	}
	if ( ! isSupportedBackupFilename( base.name ) ) {
		throw new Error( __( 'Choose a blueprint, backup, export, or existing WordPress folder.' ) );
	}
	return { ...base, file: base, isEmpty: false, isWordPress: false };
}
