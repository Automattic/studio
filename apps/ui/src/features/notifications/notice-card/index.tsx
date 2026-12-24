import { Button, IconButton, Spinner } from '@studio/ds';
import {
	ArchiveIcon,
	MapIcon,
	DatabaseIcon,
	ChevronRightIcon,
	CircleXIcon,
	CircleInfoIcon,
	CircleCheckIcon,
	TriangleAlertIcon,
	XIcon,
} from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useLayoutEffect, useRef, useState } from 'react';
import { ProviderLogo } from '@/lib/provider-logo';
import type { Notice, NoticeIntent } from '@/data/app-messages';
import styles from './style.module.css';

function StatusIcon( { intent, source }: { intent: NoticeIntent; source?: 'studio' } ) {
	const iconIntent = source === 'studio' ? 'info' : intent;
	return (
		<span className={ styles.status } data-intent={ iconIntent } aria-hidden="true">
			{
				{
					info: <CircleInfoIcon />,
					warning: <TriangleAlertIcon />,
					success: <CircleCheckIcon />,
					error: <CircleXIcon />,
				}[ iconIntent ]
			}
		</span>
	);
}

function NoticeDescription( { notice }: { notice: Notice } ) {
	const text = notice.description?.trimEnd() ?? '';
	const descriptionText = /[.!?…。！？]$/u.test( text )
		? text
		: sprintf(
				/* translators: %s: notification detail without terminal punctuation. */
				__( '%s.' ),
				text
		  );
	const [ expanded, setExpanded ] = useState( false );
	const ref = useRef< HTMLParagraphElement >( null );
	const [ clamped, setClamped ] = useState( true );
	const [ expandable, setExpandable ] = useState( false );
	useLayoutEffect( () => {
		const description = ref.current;
		const summary = description?.parentElement;
		if ( ! description || ! summary || ! clamped ) {
			return;
		}
		const update = () => {
			// Measure at full width so the disclosure can't cause the overflow it detects.
			summary.setAttribute( 'data-measuring', '' );
			const overflows = description.scrollHeight > description.clientHeight + 1;
			summary.removeAttribute( 'data-measuring' );
			setExpandable( overflows );
		};
		update();
		const observer = new ResizeObserver( update );
		observer.observe( description );
		return () => observer.disconnect();
	}, [ notice.description, clamped ] );
	const toggle = () => {
		setExpanded( ! expanded );
		// Without size interpolation the height snaps and no transition ends.
		if (
			! expanded ||
			! globalThis.CSS?.supports( 'interpolate-size', 'allow-keywords' ) ||
			window.matchMedia?.( '(prefers-reduced-motion: reduce)' ).matches
		) {
			setClamped( expanded );
		}
	};

	return (
		<div className={ styles.details }>
			<div className={ styles.summary }>
				<p
					ref={ ref }
					className={ styles.description }
					data-expanded={ expanded || undefined }
					data-clamped={ clamped || undefined }
					onTransitionEnd={ ( event ) => {
						if ( event.propertyName === 'max-height' && ! expanded ) {
							setClamped( true );
						}
					} }
				>
					{ descriptionText }
				</p>
				{ expandable || ! clamped ? (
					<button
						type="button"
						className={ styles.toggle }
						data-notice-toggle=""
						aria-expanded={ expanded }
						aria-label={ sprintf(
							/* translators: %s: notification title. */
							__( 'View notification: %s' ),
							notice.title
						) }
						onClick={ toggle }
					>
						<span className={ styles.chevron } aria-hidden="true">
							<ChevronRightIcon />
						</span>
					</button>
				) : null }
			</div>
		</div>
	);
}

export function NoticeCard( {
	className,
	notice,
	onDismiss,
	variant = 'floating',
}: {
	className?: string;
	variant?: 'floating' | 'inline';
	notice: Notice;
	onDismiss?: () => void;
} ) {
	return (
		<div
			className={ clsx( styles.card, variant === 'inline' && styles.inline, className ) }
			role={
				variant === 'inline' ? ( notice.intent === 'error' ? 'alert' : 'status' ) : 'presentation'
			}
			data-control-size="compact"
			data-intent={ notice.intent }
			onClick={ ( event ) => {
				const target = event.target;
				if (
					event.defaultPrevented ||
					! ( target instanceof Element ) ||
					! event.currentTarget.contains( target ) ||
					target.closest( 'button, a, input, select, textarea, [contenteditable]' ) ||
					event.currentTarget.ownerDocument.getSelection()?.isCollapsed === false
				) {
					return;
				}
				event.currentTarget.querySelector< HTMLButtonElement >( '[data-notice-toggle]' )?.click();
			} }
		>
			{ notice.processing ? (
				<span className={ styles.processing } aria-hidden="true">
					<Spinner />
				</span>
			) : typeof notice.icon === 'object' ? (
				<ProviderLogo { ...notice.icon } className={ styles.providerLogo } />
			) : notice.icon ? (
				<span className={ styles.status } aria-hidden="true">
					{
						{ archive: <ArchiveIcon />, database: <DatabaseIcon />, map: <MapIcon /> }[
							notice.icon
						]
					}
				</span>
			) : (
				<StatusIcon intent={ notice.intent } source={ notice.source } />
			) }
			<div className={ styles.titleSummary }>
				<p className={ clsx( styles.title, notice.processing && 'studio-shimmer' ) }>
					{ notice.title.replace( /(?<!\.)\.$/, '' ) }
				</p>
			</div>
			{ notice.action ? (
				<div className={ styles.trailing }>
					<Button
						variant="neutral"
						disabled={ notice.actionPending }
						loading={ variant === 'inline' && notice.actionPending }
						loadingMode={ variant === 'inline' ? 'replace' : 'leading' }
						aria-busy={ notice.actionPending || undefined }
						onClick={ notice.action.onClick }
					>
						{ notice.action.label }
					</Button>
				</div>
			) : null }
			{ notice.description && notice.description !== notice.title ? (
				<NoticeDescription notice={ notice } />
			) : null }

			{ onDismiss ? (
				<IconButton
					className={ styles.close }
					size="compact"
					icon={ <XIcon width={ 12 } height={ 12 } /> }
					label={ sprintf(
						/* translators: %s: notification title. */
						__( 'Dismiss “%s”' ),
						notice.title
					) }
					tooltipLabel={ __( 'Dismiss' ) }
					onClick={ onDismiss }
				/>
			) : null }
		</div>
	);
}
