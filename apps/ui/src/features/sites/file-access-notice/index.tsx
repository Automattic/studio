import { Alert, AlertActions, AlertDescription, AlertTitle, Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useIsSiteBusy, useUpdateSite } from '@/data/queries/use-sites';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SiteFileAccess } from '@studio/common/lib/site-file-access';

export function FileAccessNotice( { site }: { site: SiteDetails } ) {
	const updateSite = useUpdateSite();
	const isBusy = useIsSiteBusy( site );
	const title = __( 'This site can run faster with All files access' );
	const disabled = isBusy || updateSite.isPending;
	const save = ( fileAccess: SiteFileAccess ) =>
		updateSite.mutate( { site: { ...site, fileAccess } } );

	return (
		<Alert role="group" aria-label={ title } className={ styles.notice }>
			<AlertTitle>{ title }</AlertTitle>
			<AlertDescription>
				{ __( 'All files lets PHP read files outside the site folder.' ) }
			</AlertDescription>
			<AlertActions>
				<Button variant="accent" disabled={ disabled } onClick={ () => save( 'all-files' ) }>
					{ __( 'Switch to All files' ) }
				</Button>
				<Button disabled={ disabled } onClick={ () => save( 'site-directory' ) }>
					{ __( 'Keep Site directory' ) }
				</Button>
			</AlertActions>
			{ updateSite.isError && (
				<AlertDescription role="alert">{ __( 'Unable to save file access.' ) }</AlertDescription>
			) }
		</Alert>
	);
}
