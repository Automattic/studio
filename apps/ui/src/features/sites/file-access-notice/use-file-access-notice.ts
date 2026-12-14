import { __ } from '@wordpress/i18n';
import { useEffect, useRef } from 'react';
import { clearToast, toast } from '@/data/app-messages';
import { useUpdateSite } from '@/data/queries/use-sites';
import type { SiteDetails } from '@/data/core';
import type { SiteFileAccess } from '@studio/common/lib/site-file-access';

// Sites created before file access was saved run in Site directory mode without a choice.
// Offer All files once; dismissing keeps Site directory as an explicit choice.
export function useFileAccessNotice( site: SiteDetails | undefined ) {
	const { mutateAsync: updateSite } = useUpdateSite();
	const latest = useRef( { site, updateSite } );
	useEffect( () => {
		latest.current = { site, updateSite };
	} );
	const siteId = site?.fileAccess === undefined ? site?.id : undefined;

	useEffect( () => {
		if ( ! siteId ) return;
		const id = `file-access-${ siteId }`;
		const save = ( fileAccess: SiteFileAccess ) => {
			const { site: current, updateSite: update } = latest.current;
			return current ? update( { site: { ...current, fileAccess } } ) : undefined;
		};
		toast.info( __( 'This site can run faster with All files access' ), {
			id,
			description: __( 'All files lets PHP read files outside the site folder.' ),
			durationMs: 0,
			action: { label: __( 'Switch to All files' ), onClick: () => save( 'all-files' ) },
			onDismiss: () => void save( 'site-directory' )?.catch( () => undefined ),
		} );
		return () => clearToast( id );
	}, [ siteId ] );
}
