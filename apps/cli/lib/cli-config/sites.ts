import fs from 'fs';
import path from 'path';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { arePathsEqual, isWordPressDirectory } from '@studio/common/lib/fs-utils';
import { __ } from '@wordpress/i18n';
import { LoggerError } from 'cli/lib/logger-error';
import type { ConfigSite } from '@studio/common/lib/config/schema';

export async function getSiteByFolder( siteFolder: string ): Promise< ConfigSite > {
	const config = await readConfig();
	const site = config.sites.find( ( site ) => arePathsEqual( site.path, siteFolder ) );

	if ( ! site ) {
		if ( isWordPressDirectory( siteFolder ) ) {
			throw new LoggerError(
				__( 'The specified directory is not added to Studio. Use `studio create` to add it.' )
			);
		}

		throw new LoggerError( __( 'The specified directory is not added to Studio.' ) );
	}

	return site;
}

// As in arePathsEqual, the resolved name still matches if either stat fails.
function sitePathKeys( folder: string ): string[] {
	const resolved = path.resolve( folder );
	try {
		const stats = fs.statSync( resolved, { throwIfNoEntry: false } );
		if ( stats ) {
			return [ resolved, `${ stats.dev }:${ stats.ino }` ];
		}
	} catch {
		// An inaccessible path can still match by name.
	}
	return [ resolved ];
}

// Like WP-CLI, finds the site from any directory inside it, not only its root.
export async function getSiteContainingFolder( folder: string ): Promise< ConfigSite > {
	const { sites } = await readConfig();
	const firstByPath = new Map< string, number >();
	let directory = path.resolve( folder );
	const start = sitePathKeys( directory );
	for ( const [ index, site ] of sites.entries() ) {
		for ( const key of sitePathKeys( site.path ) ) {
			if ( start.includes( key ) ) {
				return site;
			}
			if ( ! firstByPath.has( key ) ) {
				firstByPath.set( key, index );
			}
		}
	}

	while ( path.dirname( directory ) !== directory ) {
		directory = path.dirname( directory );
		let first = sites.length;
		for ( const key of sitePathKeys( directory ) ) {
			first = Math.min( first, firstByPath.get( key ) ?? sites.length );
		}
		if ( first < sites.length ) {
			return sites[ first ];
		}
	}
	return getSiteByFolder( folder );
}

export async function findSiteByFolder( siteFolder: string ): Promise< ConfigSite | undefined > {
	const config = await readConfig();
	return config.sites.find( ( site ) => arePathsEqual( site.path, siteFolder ) );
}

export async function findSiteById( siteId: string ): Promise< ConfigSite | undefined > {
	const config = await readConfig();
	return config.sites.find( ( site ) => site.id === siteId );
}

export { getSiteUrl } from '@studio/common/sites/site-url';

export async function updateSiteLatestCliPid( siteId: string, pid: number ): Promise< void > {
	return updateConfig( ( config ) => {
		const site = config.sites.find( ( s ) => s.id === siteId );

		if ( ! site ) {
			throw new LoggerError( __( 'Site not found' ) );
		}

		site.latestCliPid = pid;
	} );
}

export async function clearSiteLatestCliPid( siteId: string ): Promise< void > {
	return updateConfig( ( config ) => {
		const site = config.sites.find( ( s ) => s.id === siteId );

		if ( ! site ) {
			throw new LoggerError( __( 'Site not found' ) );
		}

		delete site.latestCliPid;
	} );
}

export async function updateSitePhpVersion( siteId: string, phpVersion: string ): Promise< void > {
	return updateConfig( ( config ) => {
		const site = config.sites.find( ( s ) => s.id === siteId );

		if ( ! site ) {
			throw new LoggerError( __( 'Site not found' ) );
		}

		site.phpVersion = phpVersion;
	} );
}

export async function removeSiteFromConfig( siteId: string ): Promise< void > {
	return updateConfig( ( config ) => {
		config.sites = config.sites.filter( ( s ) => s.id !== siteId );
	} );
}
