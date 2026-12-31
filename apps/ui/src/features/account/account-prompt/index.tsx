import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import {
	StudioIcon,
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useState, type ComponentProps, type ReactNode, type Ref, type RefObject } from 'react';
import { useAnalyticsExposure } from '@/data/account-analytics';
import { BrowserAccountAction } from './actions';
import { AnnotationIllustration } from './annotation-illustration';
import site1 from './assets/site-1.png';
import site2 from './assets/site-2.png';
import site3 from './assets/site-3.png';
import styles from './style.module.css';
import type { AuthAnalytics } from '@studio/common/lib/auth-tracks';
import type { TracksAuthSource } from '@studio/common/lib/record-tracks-event';

// Asks a signed-out user to create a WordPress.com account or log in before
// something that needs one, like publishing or sharing.
export function AccountPrompt( {
	title,
	description,
	source,
	analytics,
	scope,
	active = true,
	onAuthenticateStart,
	onContinue,
	onSkip,
	secondaryLabel,
	leadAction,
	busy,
	disabled,
	flush,
	inDialog = false,
	showStudioIcon = true,
	illustration = 'sites',
	beforeActions,
	className,
}: {
	title: string;
	description: string;
	source: TracksAuthSource;
	analytics?: AuthAnalytics;
	scope?: string;
	active?: boolean;
	onAuthenticateStart?: () => void;
	onContinue?: () => void;
	onSkip?: () => void;
	secondaryLabel?: string;
	leadAction?: { label: string; onClick: () => void };
	busy?: boolean;
	disabled?: boolean;
	/** Drops the offsets that space it inside a dialog, for a container that spaces it already. */
	flush?: boolean;
	inDialog?: boolean;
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
	const artwork =
		illustration === 'annotations' ? (
			<AnnotationIllustration />
		) : (
			<AccountPromptArtwork showStudioIcon={ showStudioIcon } />
		);
	const message =
		offline && ! onContinue
			? __( 'Connect to the internet to log in or create an account.' )
			: description;
	const accountIsSecondary = Boolean( leadAction );
	const actions = (
		<>
			{ beforeActions }
			{ leadAction && (
				<Button
					variant="accent"
					size="xl"
					disabled={ busy || disabled }
					onClick={ leadAction.onClick }
				>
					{ leadAction.label }
				</Button>
			) }
			{ onContinue ? (
				<Button
					variant={ accountIsSecondary ? 'outline' : 'accent' }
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
					secondary={ accountIsSecondary }
					onAuthenticateStart={ onAuthenticateStart }
				/>
			) }
			{ onSkip && ! leadAction && (
				<Button variant="muted-ghost" disabled={ busy || disabled } onClick={ onSkip }>
					{ secondaryLabel ?? __( 'Not now' ) }
				</Button>
			) }
		</>
	);

	if ( inDialog ) {
		return (
			<>
				<DialogHeader ref={ exposure } illustration={ artwork }>
					<DialogTitle>{ title }</DialogTitle>
					<DialogDescription>{ message }</DialogDescription>
				</DialogHeader>
				<DialogFooter>{ actions }</DialogFooter>
			</>
		);
	}

	return (
		<div ref={ exposure } className={ clsx( styles.body, flush && styles.flush, className ) }>
			{ artwork }
			<h2 className={ styles.title }>{ title }</h2>
			<p className={ styles.description }>{ message }</p>
			<div className={ styles.actions }>{ actions }</div>
		</div>
	);
}

export function AccountPromptArtwork( { showStudioIcon }: { showStudioIcon: boolean } ) {
	return (
		<div aria-hidden="true" className={ styles.illustration }>
			<span className={ styles.cardStart } style={ { backgroundImage: `url(${ site1 })` } } />
			<span className={ styles.cardEnd } style={ { backgroundImage: `url(${ site3 })` } } />
			<span className={ styles.cardCenter } style={ { backgroundImage: `url(${ site2 })` } } />
			{ showStudioIcon ? <StudioIcon className={ styles.studioIcon } /> : null }
		</div>
	);
}

export function AccountPromptDialog( {
	open,
	onOpenChange,
	finalFocus,
	initialFocus,
	ref,
	footer,
	className,
	...prompt
}: Omit< Parameters< typeof AccountPrompt >[ 0 ], 'inDialog' > & {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	finalFocus?: RefObject< HTMLElement | null >;
	initialFocus?: ComponentProps< typeof DialogContent >[ 'initialFocus' ];
	ref?: Ref< HTMLDivElement >;
	footer?: ReactNode;
} ) {
	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent
				ref={ ref }
				layout="illustrated"
				className={ className }
				finalFocus={ finalFocus }
				initialFocus={ initialFocus }
			>
				<AccountPrompt { ...prompt } active={ open } inDialog />
				{ footer && <div className={ styles.footer }>{ footer }</div> }
			</DialogContent>
		</Dialog>
	);
}
