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
import { useLogin } from '@/data/queries/use-auth-user';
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
	onCreateAccount,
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
		<div ref={ exposure } className={ clsx( styles.body, flush && styles.flush, className ) }>
			{ illustration === 'annotations' ? (
				<AnnotationIllustration />
			) : (
				<AccountPromptArtwork showStudioIcon={ showStudioIcon } />
			) }
			<h2 className={ styles.title }>{ title }</h2>
			<p id={ descriptionId } className={ styles.description }>
				{ offline && ! onContinue
					? __( 'Connect to the internet to create an account or log in.' )
					: description }
			</p>
			{ error ? (
				<p role="alert" className={ styles.error }>
					{ error instanceof Error ? error.message : String( error ) }
				</p>
			) : null }
			<div className={ styles.actions }>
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
