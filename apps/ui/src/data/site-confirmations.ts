import { HandRaisedIcon, ShieldAlertIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';

export const getSiteConfirmationSettingLabel = () => __( 'Confirming site changes' );

export function getSiteConfirmationOption( skipConfirmations: boolean ) {
	return skipConfirmations
		? {
				label: __( 'Approve for me' ),
				description: __( 'Still asks before exposing secrets or risking serious harm.' ),
				icon: ShieldAlertIcon,
		  }
		: {
				label: __( 'Ask for approval' ),
				description: __(
					'Asks before deleting or replacing work you didn’t specify or making major changes to a live site.'
				),
				icon: HandRaisedIcon,
		  };
}
