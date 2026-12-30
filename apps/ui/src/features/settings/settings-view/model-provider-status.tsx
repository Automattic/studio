import { __ } from '@wordpress/i18n';
import styles from './style.module.css';

export function ModelProviderStatus( {
	detail,
	local = false,
}: {
	detail?: string;
	local?: boolean;
} ) {
	return (
		<>
			<span className={ styles.modelProviderStatus }>
				{ local ? __( 'Connected' ) : __( 'Authenticated' ) }
			</span>
			{ detail && <> · { detail }</> }
		</>
	);
}
