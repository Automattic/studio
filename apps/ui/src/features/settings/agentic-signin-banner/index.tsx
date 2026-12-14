import { __ } from '@wordpress/i18n';
import { BrowserAccountAction } from '@/features/account';
import styles from './style.module.css';
import type { TracksAuthSource } from '@studio/common/lib/record-tracks-event';

export function SigninNotice( { source }: { source: TracksAuthSource } ) {
	return (
		<section className={ styles.root } aria-label={ __( 'WordPress.com account' ) }>
			<p className={ styles.description }>
				{ __( 'See your WordPress.com AI credits and preview usage.' ) }
			</p>
			<BrowserAccountAction
				source={ source }
				analytics={ { placement: 'settings_usage', intent: 'usage' } }
				compact
				trackExposure
			/>
		</section>
	);
}
