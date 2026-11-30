import { IconButton } from '@studio/ds';
import { ShareIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { requestHeaderPanel } from '@/data/use-open-header-panel';
import { ShareStatusIcon, useShareStatus } from '@/features/sharing';
import type { SiteDetails } from '@/data/core';
export function ShareButton( props: { site: SiteDetails; className?: string } ) {
	const status = useShareStatus( props.site.id );
	return (
		<span className={ props.className }>
			<IconButton
				label={ __( 'Share' ) }
				icon={ <ShareStatusIcon icon={ <ShareIcon /> } status={ status } /> }
				aria-description={ status.label }
				tooltipSide="bottom"
				onClick={ ( event ) =>
					requestHeaderPanel( {
						panel: 'share',
						siteId: props.site.id,
						trigger: event.currentTarget,
					} )
				}
			/>
		</span>
	);
}

export { PublishButton } from './publish-button';
