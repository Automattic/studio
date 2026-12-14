import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { CloudPage } from '../cloud-page';
import styles from '../style.module.css';

/** For a visitor who isn't signed in. */
export function CloudSignIn( {
	onSignIn,
	description,
}: {
	onSignIn: () => void;
	// What signing in opens, where it isn't a machine of the user's own.
	description?: string;
} ) {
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
					{ description ??
						__(
							'Your sites and Studio Code on a machine of your own, from any browser. Log in with your WordPress.com account to open your workspace.'
						) }
				</p>
				<div className={ styles.actions }>{ signIn }</div>
			</div>
		</CloudPage>
	);
}
