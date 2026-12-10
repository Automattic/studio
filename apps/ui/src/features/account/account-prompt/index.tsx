import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { Button } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { useAnalyticsExposure } from '@/data/account-analytics';
import { BrowserAccountAction } from './actions';
import { IllustratedDialog, IllustratedPrompt } from './illustrated-dialog';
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
	onAuthenticateStart,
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
	onAuthenticateStart?: () => void;
	onContinue?: () => void;
	onSkip?: () => void;
	secondaryLabel?: string;
	busy?: boolean;
	disabled?: boolean;
	/** Drops the offsets that space it inside a dialog, for a container that spaces it already. */
	flush?: boolean;
	showStudioIcon?: boolean;
	illustration?: 'sites' | 'annotations';
	/** Shown above the account action, such as the terms of service. */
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
	return (
		<IllustratedPrompt
			title={ title }
			description={
				offline && ! onContinue
					? __( 'Connect to the internet to log in or create an account.' )
					: description
			}
			descriptionId={ descriptionId }
			illustration={ illustration }
			showStudioIcon={ showStudioIcon }
			flush={ flush }
			className={ className }
			ref={ exposure }
		>
			{ beforeActions }
			{ onContinue ? (
				<Button
					variant="accent"
					loadingMode="replace"
					size="xl"
					disabled={ busy || disabled }
					loading={ busy }
					onClick={ onContinue }
				>
					{ __( 'Continue' ) }
				</Button>
			) : (
				<BrowserAccountAction
					source={ source }
					analytics={ context }
					scope={ scope }
					disabled={ busy || disabled }
					onAuthenticateStart={ onAuthenticateStart }
				/>
			) }
			{ onSkip && (
				<Button
					variant="inline-accent"
					size="inline"
					disabled={ busy || disabled }
					onClick={ onSkip }
				>
					{ secondaryLabel ?? __( 'Not now' ) }
				</Button>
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
