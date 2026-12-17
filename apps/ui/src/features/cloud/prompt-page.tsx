import { Button } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { CloudPage } from './cloud-page';
import styles from './style.module.css';

export function PromptPage( {
	prompt,
	signedIn,
	onContinue,
	retryLabel,
	error,
}: {
	prompt?: string;
	signedIn?: boolean;
	onContinue?: () => void;
	retryLabel?: string;
	error?: string;
} ) {
	return (
		<CloudPage action={ null }>
			<div className={ styles.sectionHead }>
				<h1 className={ styles.title }>
					{ error ? __( 'Couldn’t start your chat' ) : __( 'Build with WordPress Studio' ) }
				</h1>
				<p className={ styles.lede } role={ error ? 'alert' : undefined }>
					{ error ||
						__(
							'Create a private preview site on WordPress.com and send these instructions to Studio Code. This uses AI credits.'
						) }
				</p>
				{ error && prompt && ! onContinue && (
					<p className={ styles.lede }>
						{ __(
							'Copy your instructions and check your sites in WordPress Studio before creating another preview.'
						) }
					</p>
				) }
				{ prompt && (
					<p className={ styles.prompt } dir="auto">
						{ prompt }
					</p>
				) }
				<div className={ styles.actions }>
					{ onContinue && (
						<Button className={ styles.primary } variant="accent" onClick={ onContinue }>
							{ retryLabel ??
								( signedIn ? __( 'Create site and start chat' ) : __( 'Log in and create site' ) ) }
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
