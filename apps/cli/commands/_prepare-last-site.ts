import fs from 'node:fs';
import os from 'node:os';
import { readConfig } from '@studio/common/lib/config/store';
import { resolveSupportedPhpVersion } from '@studio/common/lib/php-binary-metadata';
import { scanWordPressFiles } from 'cli/lib/native-php/antivirus-scan';
import { runPhpCommand } from 'cli/lib/native-php/php-process';
import { getLoadedFilesListPaths } from 'cli/lib/native-php/site-runtime';

function getLastStartTime( siteId: string ): number {
	try {
		return fs.statSync( getLoadedFilesListPaths( siteId ).start ).mtimeMs;
	} catch {
		return 0;
	}
}

/**
 * Run by the desktop app in the background as it opens on Windows, so that the site started last,
 * likely the next one to start, does so faster. After the computer restarts, Microsoft Defender
 * scans PHP and each of the site's files again when they are first opened, which is most of the
 * wait. Starting a site works without this, or while it runs.
 */
export async function commandHandler(): Promise< void > {
	try {
		// The PHP processes inherit this.
		os.setPriority( os.constants.priority.PRIORITY_BELOW_NORMAL );
		const { sites } = await readConfig();
		if ( sites.some( ( { autoStart } ) => autoStart ) ) {
			// The app starts those as it opens, which is better left alone.
			return;
		}
		const [ site ] = sites
			.filter( ( { id } ) => getLastStartTime( id ) )
			.sort( ( a, b ) => getLastStartTime( b.id ) - getLastStartTime( a.id ) );
		if ( ! site ) {
			return;
		}
		const phpVersion = resolveSupportedPhpVersion( site.phpVersion );
		await Promise.all( [
			// Loads PHP with its extensions, which the scan leaves out.
			runPhpCommand( [ '-r', '' ], { phpVersion, siteFolder: site.path } ),
			scanWordPressFiles( site.path, phpVersion, undefined, site.id ),
		] );
	} catch ( error ) {
		console.error( 'Failed to prepare the site started last:', error );
	}
}
