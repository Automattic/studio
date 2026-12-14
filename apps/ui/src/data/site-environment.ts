import { __ } from '@wordpress/i18n';
import type { ProviderSites, SitesProviderId } from '@studio/providers';

type Remote = ProviderSites[ SitesProviderId ];

export function siteAddress( url: string ) {
	return url.replace( /^https?:\/\//, '' ).replace( /\/$/, '' );
}

function environment( site?: Remote ) {
	if ( site && 'isPressable' in site ) {
		if ( site.isStaging || site.environmentType === 'staging' ) return 'staging';
		if ( site.isPressable && site.environmentType === 'development' ) return 'development';
	}
	return 'live';
}

export function getEnvironmentLabel( site?: Remote ) {
	switch ( environment( site ) ) {
		case 'staging':
			return __( 'Staging' );
		case 'development':
			return __( 'Development' );
	}
}

export function getRemoteEditNotice( site?: Remote ) {
	switch ( environment( site ) ) {
		case 'staging':
			return __( 'Edits apply directly to the staging site.' );
		case 'development':
			return __( 'Edits apply directly to the development site.' );
		default:
			return __( 'Edits here go live immediately.' );
	}
}

export function getOpenRemoteLabel( site: Remote ) {
	switch ( environment( site ) ) {
		case 'staging':
			return __( 'Open staging site' );
		case 'development':
			return __( 'Open development site' );
		default:
			return __( 'Open live site' );
	}
}

export function getWorkRemoteLabel( site: Remote ) {
	switch ( environment( site ) ) {
		case 'staging':
			return __( 'Work on staging site' );
		case 'development':
			return __( 'Work on development site' );
		default:
			return __( 'Work on live site' );
	}
}

export function canCreateLocalCopy( site: Remote ) {
	if ( 'syncSupport' in site ) return site.syncSupport === 'syncable';
	return 'contentDir' in site && ! site.multisite;
}
