import { ExternalLinkIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useEffect, useState } from 'react';
import { PlanIcon } from './plan-icon';
import { wpcomPlanUrl, type SyncSite } from './sites/site';
import type { ProviderUi, SiteRowsProps } from '../types';

function WpcomSiteRows( { site, disabled, openUrl, run, Row }: SiteRowsProps< SyncSite > ) {
	const hasPlan = !! wpcomPlanUrl( site );
	const [ purchaseId, setPurchaseId ] = useState< number | null >();
	useEffect( () => {
		if ( ! hasPlan ) return;
		let active = true;
		run( 'plan-purchase', { siteId: String( site.id ) } ).then(
			( id ) => {
				if ( active ) setPurchaseId( typeof id === 'number' ? id : null );
			},
			() => {
				if ( active ) setPurchaseId( null );
			}
		);
		return () => {
			active = false;
		};
	}, [ run, site.id, hasPlan ] );
	const planUrl = wpcomPlanUrl( site, purchaseId );
	if ( ! planUrl ) {
		return null;
	}
	return (
		<Row
			icon={ <PlanIcon /> }
			label={ __( 'Plan' ) }
			trailing={
				<>
					{ site.planName || __( 'Paid plan' ) }
					<ExternalLinkIcon />
				</>
			}
			disabled={ disabled || purchaseId === undefined }
			onClick={ () => openUrl( planUrl ) }
		/>
	);
}

export const wpcomUi: ProviderUi< SyncSite > = { SiteRows: WpcomSiteRows };
