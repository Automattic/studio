import { WordPressIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import styles from './startup-screen.module.css';

export function StartupScreen() {
	return (
		<div className={ styles.root } role="status" aria-label={ __( 'Loading WordPress Studio…' ) }>
			<WordPressIcon width={ 56 } height={ 56 } />
		</div>
	);
}
