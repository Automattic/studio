import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { CloudPage } from '../cloud-page';
import styles from '../style.module.css';

/** For a visitor who isn't signed in. */
export function CloudSignIn( { onSignIn }: { onSignIn: () => void } ) {
	const signIn = (
		<Button variant="accent" type="button" className={ styles.primary } onClick={ onSignIn }>
			{ __( 'Log in with WordPress.com' ) }
		</Button>
	);
	return (
		<CloudPage action={ null }>
			<div className={ styles.sectionHead }>
				<span className={ styles.pill }>{ __( 'Studio Cloud' ) }</span>
				<h1 className={ styles.title }>{ __( 'Your Studio, in the cloud.' ) }</h1>
				<p className={ styles.lede }>
					{ __(
						'Your WordPress.com sites and Studio Code, from any browser. Log in with your WordPress.com account to open your workspace.'
					) }
				</p>
				<div className={ styles.actions }>{ signIn }</div>
			</div>
		</CloudPage>
	);
}
