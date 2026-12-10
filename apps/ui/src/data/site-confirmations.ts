import { HandRaisedIcon, ShieldAlertIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';

export const getSiteConfirmationSettingLabel = () => __( 'Confirming site changes' );

export function getSiteConfirmationOption( skipConfirmations: boolean ) {
	return skipConfirmations
		? {
				label: __( 'Skip confirmations' ),
				description: __(
					'Still ask before exposing secrets or risking serious harm to your computer or accounts.'
				),
				icon: ShieldAlertIcon,
		  }
		: {
				label: __( 'Ask for confirmations' ),
				description: __(
					'Ask before deleting or replacing work you didn’t specify, or making major changes to a live site.'
				),
				icon: HandRaisedIcon,
		  };
}
