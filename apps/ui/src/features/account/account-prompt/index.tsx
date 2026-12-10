import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { Button } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { useAnalyticsExposure } from '@/data/account-analytics';
import { useLogin } from '@/data/queries/use-auth-user';
import { IllustratedDialog, IllustratedPrompt } from './illustrated-dialog';
import styles from './style.module.css';
import type { AuthAnalytics } from '@studio/common/lib/auth-tracks';
import type { TracksAuthSource } from '@studio/common/lib/record-tracks-event';

// Asks a signed-out user to create a WordPress.com account or log in before
// something that needs one, like publishing or sharing.
export function AccountPrompt( {
	title,
	description,
	descriptionId,
	source,
	analytics,
	scope,
	active = true,
	onCreateAccount,
	onContinue,
	onSkip,
	secondaryLabel,
	busy,
	disabled,
	flush,
	showStudioIcon,
	illustration,
	beforeActions,
	className,
}: {
	title: string;
	description: string;
	descriptionId?: string;
	source: TracksAuthSource;
	analytics?: AuthAnalytics;
	scope?: string;
	active?: boolean;
	onCreateAccount?: () => void;
	onContinue?: () => void;
	onSkip?: () => void;
	secondaryLabel?: string;
	busy?: boolean;
	disabled?: boolean;
	/** Drops the offsets that space it inside a dialog, for a container that spaces it already. */
	flush?: boolean;
	showStudioIcon?: boolean;
	illustration?: 'sites' | 'annotations';
	/** Shown just above the buttons, such as the terms both of them accept. */
	beforeActions?: ReactNode;
	className?: string;
} ) {
	const offline = useOffline();
	const [ journeyId ] = useState( () => crypto.randomUUID() );
	const context = analytics
		? { ...analytics, journey_id: analytics.journey_id ?? journeyId }
		: undefined;
	const exposure = useAnalyticsExposure(
		TRACKS_EVENTS.ACCOUNT_PROMPT_VIEWED,
		{ source, ...context },
		active && ! onContinue
	);
	const login = useLogin( { source, analytics: context, scope } );
	const signup = useLogin( { signup: true, source, analytics: context, scope } );
	const pending = busy || disabled;
	const error = login.error ?? signup.error;
	return (
		<IllustratedPrompt
			title={ title }
			description={
				offline && ! onContinue
					? __( 'Connect to the internet to create an account or log in.' )
					: description
			}
			descriptionId={ descriptionId }
			illustration={ illustration }
			showStudioIcon={ showStudioIcon }
			flush={ flush }
			className={ className }
			ref={ exposure }
			notice={
				error ? (
					<p role="alert" className={ styles.error }>
						{ error instanceof Error ? error.message : String( error ) }
					</p>
				) : null
			}
		>
			{ beforeActions }
			<Button
				variant="accent"
				loadingMode="replace"
				size="xl"
				disabled={ ( ! onContinue && offline ) || pending }
				loading={ busy }
				onClick={ () => {
					if ( onContinue ) {
						onContinue();
					} else {
						onCreateAccount?.();
						signup.mutate();
					}
				} }
			>
				{ onContinue
					? __( 'Continue' )
					: onSkip
					? __( 'Continue with WordPress.com' )
					: __( 'Create account' ) }
			</Button>
			{ ( onSkip || ! onContinue ) && (
				<p className={ styles.loginPrompt }>
					{ ! onSkip && <>{ __( 'Already have an account?' ) } </> }
					<Button
						variant="inline-accent"
						size="inline"
						disabled={ onSkip ? busy || disabled : offline || pending }
						onClick={ () => {
							if ( onSkip ) {
								onSkip();
							} else {
								login.mutate();
							}
						} }
					>
						{ onSkip ? secondaryLabel ?? __( 'Not now' ) : __( 'Log in' ) }
					</Button>
				</p>
			) }
		</IllustratedPrompt>
	);
}

export function AccountPromptDialog( {
	open,
	onOpenChange,
	finalFocus,
	initialFocus,
	ref,
	footer,
	...prompt
}: Parameters< typeof AccountPrompt >[ 0 ] &
	Omit< ComponentProps< typeof IllustratedDialog >, 'children' | 'title' > ) {
	return (
		<IllustratedDialog
			open={ open }
			onOpenChange={ onOpenChange }
			title={ prompt.title }
			ref={ ref }
			finalFocus={ finalFocus }
			initialFocus={ initialFocus }
			footer={ footer }
		>
			{ ( descriptionId ) => (
				<AccountPrompt { ...prompt } active={ open } descriptionId={ descriptionId } flush />
			) }
		</IllustratedDialog>
	);
}
