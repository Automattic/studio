import { CloudIcon, GlobeIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import type { AccountSite as Remote } from '@studio/common/lib/remote-sites';

export function siteAddress( url: string ) {
	return url.replace( /^https?:\/\//, '' ).replace( /\/$/, '' );
}

function environment( site?: Remote ) {
	if ( site?.preview ) return 'preview';
	if ( site && 'isPressable' in site ) {
		if ( site.isStaging || site.environmentType === 'staging' ) return 'staging';
		if ( site.isPressable && site.environmentType === 'development' ) return 'development';
	}
	return 'live';
}

export function getSiteType( remote?: Remote ) {
	if ( ! remote ) return 'local';
	return remote.preview ? 'preview' : 'live';
}

export const siteIcons = {
	local: GlobeIcon,
	preview: GlobeIcon,
	live: CloudIcon,
};

export function getEnvironmentLabel( site?: Remote ) {
	switch ( environment( site ) ) {
		case 'preview':
			return __( 'Preview' );
		case 'staging':
			return __( 'Staging' );
		case 'development':
			return __( 'Development' );
	}
}

export function getRemoteEditNotice( site: Remote | undefined, hasLocalMachine: boolean ) {
	switch ( environment( site ) ) {
		case 'preview':
			return __( 'Edits apply directly to the preview.' );
		case 'staging':
			return __( 'Edits apply directly to the staging site.' );
		case 'development':
			return __( 'Edits apply directly to the development site.' );
		default:
			return hasLocalMachine ? __( 'Edits here go live immediately.' ) : undefined;
	}
}

export function getWorkRemoteLabel( site: Remote ) {
	switch ( environment( site ) ) {
		case 'preview':
			return __( 'Work on preview' );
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
