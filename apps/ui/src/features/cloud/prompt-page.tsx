import { Button, TooltipProvider } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { StartComposer, type SitePrompt } from '@/features/composer';
import { CloudPage } from './cloud-page';
import styles from './style.module.css';

export function StartPage( {
	initial,
	error,
	onSend,
}: {
	initial: SitePrompt;
	error?: string;
	onSend: ( draft: SitePrompt ) => void;
} ) {
	return (
		<main className={ styles.start }>
			<TooltipProvider>
				<StartComposer initial={ initial } error={ error } onSend={ onSend } />
			</TooltipProvider>
		</main>
	);
}

export function PromptPage( {
	prompt,
	onContinue,
	retryLabel,
	error,
}: {
	prompt?: string;
	onContinue?: () => void;
	retryLabel?: string;
	error: string;
} ) {
	return (
		<CloudPage action={ null }>
			<div className={ styles.sectionHead }>
				<h1 className={ styles.title }>{ __( 'Couldn’t start your chat' ) }</h1>
				<p className={ styles.lede } role="alert">
					{ error }
				</p>
				{ prompt && ! onContinue && (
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
							{ retryLabel }
						</Button>
					) }
					<a className={ styles.secondary } href="/">
						{ __( 'Open WordPress Studio' ) }
					</a>
				</div>
			</div>
		</CloudPage>
	);
}
