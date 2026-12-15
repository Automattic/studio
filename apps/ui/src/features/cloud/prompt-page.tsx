import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { CloudPage } from './cloud-page';
import styles from './style.module.css';

export function PromptPage( {
	prompt,
	signedIn,
	onContinue,
	error,
}: {
	prompt?: string;
	signedIn?: boolean;
	onContinue?: () => void;
	error?: string;
} ) {
	return (
		<CloudPage action={ null }>
			<div className={ styles.sectionHead }>
				<h1 className={ styles.title }>
					{ error ? __( 'Couldn’t start your site' ) : __( 'Build with WordPress Studio' ) }
				</h1>
				{ error ? (
					<p className={ styles.lede } role="alert">
						{ error }
					</p>
				) : (
					<>
						<p className={ styles.lede }>
							{ __(
								'Create a private preview site on WordPress.com and send these instructions to Studio Code. This uses AI credits.'
							) }
						</p>
						<p className={ styles.prompt } dir="auto">
							{ prompt }
						</p>
					</>
				) }
				<div className={ styles.actions }>
					{ onContinue && (
						<Button className={ styles.primary } variant="accent" onClick={ onContinue }>
							{ signedIn ? __( 'Create site and start chat' ) : __( 'Log in and create site' ) }
						</Button>
					) }
					<a className={ styles.secondary } href="/">
						{ error ? __( 'Open WordPress Studio' ) : __( 'Cancel' ) }
					</a>
				</div>
			</div>
		</CloudPage>
	);
}
