import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import {
	StudioIcon,
	Button,
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	VisuallyHidden,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import {
	useId,
	useState,
	type ComponentProps,
	type ReactNode,
	type Ref,
	type RefObject,
} from 'react';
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
	showStudioIcon = true,
	illustration = 'sites',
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
		<div ref={ exposure } className={ clsx( styles.body, flush && styles.flush, className ) }>
			{ illustration === 'annotations' ? (
				<AnnotationIllustration />
			) : (
				<AccountPromptArtwork showStudioIcon={ showStudioIcon } />
			) }
			<h2 className={ styles.title }>{ title }</h2>
			<p id={ descriptionId } className={ styles.description }>
				{ offline && ! onContinue
					? __( 'Connect to the internet to log in or create an account.' )
					: description }
			</p>
			<div className={ styles.actions }>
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
			</div>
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
	...prompt
}: Parameters< typeof AccountPrompt >[ 0 ] & {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	finalFocus?: RefObject< HTMLElement | null >;
	initialFocus?: ComponentProps< typeof DialogContent >[ 'initialFocus' ];
	ref?: Ref< HTMLDivElement >;
	footer?: ReactNode;
} ) {
	const descriptionId = useId();
	return (
		<Dialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent
				ref={ ref }
				className={ styles.dialog }
				aria-describedby={ descriptionId }
				finalFocus={ finalFocus }
				initialFocus={ initialFocus }
			>
				<DialogHeader>
					<VisuallyHidden>
						<DialogTitle>{ prompt.title }</DialogTitle>
					</VisuallyHidden>
				</DialogHeader>
				<AccountPrompt { ...prompt } active={ open } descriptionId={ descriptionId } flush />
				{ footer && <div className={ styles.footer }>{ footer }</div> }
			</DialogContent>
		</Dialog>
	);
}
