import { __ } from '@wordpress/i18n';
import { fetchSyncableSites, toLoggerError, wpcomSites } from 'cli/lib/sync-api';
import {
	findSyncSiteByIdentifier,
	getSyncSupportError,
	pickSyncSite,
} from 'cli/lib/sync-site-picker';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { LoggerError } from 'cli/logger';
import type { StoredAuthToken } from '@studio/common/lib/auth-token';
import type { SyncSite } from '@studio/common/types/sync';

/** The remote site to pull from, and what the pull needs to reach it. */
export interface PullSource {
	url: string;
	wpComSite: SyncSite;
	wpComToken: StoredAuthToken;
	// The user chose it in the picker just now.
	picked: boolean;
}

export function normalizeSiteUrl( url: string ): string {
	const trimmedUrl = url.trim();
	const normalized = new URL(
		/^[a-z][a-z\d+.-]*:\/\//i.test( trimmedUrl ) ? trimmedUrl : `https://${ trimmedUrl }`
	);
	normalized.hash = '';
	normalized.pathname = normalized.pathname.replace( /\/+$/, '' ) || '/';
	normalized.searchParams.delete( 'reprint-api-jetpack' );
	return normalized.toString();
}

/**
 * Picks the WordPress.com or Pressable site to pull from (`identifier`, a
 * URL or site ID; the only pullable site; or the user's choice) and opens its exporter. Returns null
 * when the user cancels the picker.
 */
export async function resolveSourceSite( identifier?: string ): Promise< PullSource | null > {
	const token = await requireAuthToken( 'auth' );
	let sites: SyncSite[];
	try {
		// Reprint reads the site through Jetpack, so unpaid Atomic sites such as previews can be pulled.
		sites = await fetchSyncableSites( token.accessToken, { planRequired: false } );
	} catch ( error ) {
		throw new LoggerError( __( 'Failed to load WordPress.com sites' ), error );
	}

	let resolvedUrl: string;
	let wpComSite: SyncSite;
	let picked = false;

	if ( identifier ) {
		wpComSite = await findSyncSiteByIdentifier( sites, identifier );
		resolvedUrl = wpComSite.url;
	} else {
		const pullableSites = sites.filter( ( site ) => site.syncSupport === 'syncable' );
		if ( pullableSites.length === 0 ) {
			// A lone site gets the specific reason it can't be pulled.
			if ( sites.length === 1 ) {
				throw await getSyncSupportError( sites[ 0 ] );
			}
			throw new LoggerError(
				__(
					'No pullable WordPress.com or Pressable sites found. Pulling requires a site with hosting features enabled.'
				)
			);
		}

		if ( pullableSites.length > 1 ) {
			if ( ! process.stdin.isTTY ) {
				throw new LoggerError(
					__(
						'Multiple WordPress.com sites are available. Re-run with `--remote-site <site-url-or-id>`.'
					)
				);
			}

			// The picker shows sites that can't be pulled as disabled.
			const choice = await pickSyncSite( sites, __( 'Select a site to pull from' ) );
			if ( ! choice ) {
				return null;
			}

			wpComSite = choice;
			resolvedUrl = choice.url;
			picked = true;
		} else {
			wpComSite = pullableSites[ 0 ];
			resolvedUrl = wpComSite.url;
			console.log( `${ __( 'Using your only connected WordPress.com site:' ) } ${ resolvedUrl }` );
			console.log( '' );
		}
	}

	return {
		url: resolvedUrl,
		wpComSite,
		wpComToken: token,
		picked,
	};
}

/**
 * Opens the site's exporter, which a local Reprint pulls the site through. Reports whether the site
 * already has a migration key.
 */
export async function openExporter(
	source: PullSource
): Promise< { apiUrl: string; hasKey: boolean } > {
	try {
		return await wpcomSites.pull!.openExporter(
			{ token: source.wpComToken.accessToken },
			{ id: source.wpComSite.id, url: normalizeSiteUrl( source.url ) }
		);
	} catch ( error ) {
		throw toLoggerError( error, __( 'Failed to enable the reprint exporter' ) );
	}
}
