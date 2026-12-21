import { Button, IconButton, MarqueeLabel } from '@studio/ds';
import { CircleAlertIcon, CreditBalanceIcon, CreditIcon, XIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';
import type { ComponentType, ReactNode } from 'react';

export type ComposerNotice = {
	message: string;
	icon?: ComponentType;
	tourReason?:
		| 'offline'
		| 'provider_error'
		| 'connect'
		| 'quota_error'
		| 'provider_blocked'
		| 'verify_email'
		| 'payment_method'
		| 'credits';
	tourTitle?: string;
	tourDescription?: string;
	creditIndicator?: number | 'purchased';
	// A dialog the action opens, kept mounted with the notice.
	dialog?: ReactNode;
} & (
	| {
			action?: { label: string; onClick: () => void; ariaLabel?: string; loading?: boolean };
			onDismiss?: never;
	  }
	| { onDismiss: () => void; action?: never }
);

function NoticeTabRow( {
	message,
	icon: Icon = CircleAlertIcon,
	creditIndicator,
	action,
	onDismiss,
	blocking,
	feedback,
	role,
	tour = false,
	tourReason,
	tourTitle,
	tourDescription,
	dialog,
}: ComposerNotice & {
	feedback?: SubmitFeedback;
	role: 'alert' | 'status';
	blocking: boolean;
	tour?: boolean;
} ) {
	const text = /[\p{Sentence_Terminal}…]$/u.test( message ) ? message : `${ message }.`;
	const tourProps = {
		'data-tour-blocked': tour || undefined,
		'data-tour-reason': tourReason,
		'data-tour-title': tourTitle,
		'data-tour-description': tourDescription ?? text,
	};
	return (
		<div
			className={ styles.noticeContent }
			data-tour={ tour && ! action ? 'composer' : undefined }
			{ ...tourProps }
			role={ role }
			data-marquee-row
			data-feedback={ feedback ?? undefined }
		>
			{ creditIndicator === 'purchased' ? (
				<CreditIcon />
			) : creditIndicator !== undefined ? (
				<CreditBalanceIcon remainingFraction={ creditIndicator } />
			) : (
				<Icon />
			) }
			<MarqueeLabel>{ text }</MarqueeLabel>
			{ action ? (
				<Button
					data-tour={ tour ? 'composer' : undefined }
					{ ...tourProps }
					shape="round"
					variant={ blocking ? 'destructive' : 'outline' }
					aria-label={ action.ariaLabel }
					loading={ action.loading }
					loadingMode="replace"
					onClick={ action.onClick }
				>
					{ action.label }
				</Button>
			) : onDismiss ? (
				<IconButton
					shape="round"
					variant="muted-ghost"
					label={ creditIndicator !== undefined ? __( 'Dismiss credit notice' ) : __( 'Close' ) }
					tooltipLabel={ creditIndicator !== undefined ? __( 'Dismiss' ) : undefined }
					icon={ <XIcon /> }
					onClick={ onDismiss }
				/>
			) : null }
			{ dialog }
		</div>
	);
}

// Queued messages, questions and notices share the tray above the composer.
export function NoticeTab( {
	questionSlotRef,
	notice,
	blocking,
	role,
	feedback,
	hidden,
	tour = false,
	children,
}: {
	questionSlotRef?: ( node: HTMLDivElement | null ) => void;
	notice?: ComposerNotice;
	role: 'alert' | 'status';
	blocking: boolean;
	feedback: SubmitFeedback;
	hidden?: boolean;
	tour?: boolean;
	children?: ReactNode;
} ) {
	return (
		<div
			className={ styles.notice }
			data-has-queue={ Boolean( children ) || undefined }
			hidden={ hidden }
			data-blocking={ blocking || undefined }
		>
			{ children }
			{ notice ? (
				<NoticeTabRow
					{ ...notice }
					role={ role }
					blocking={ blocking }
					feedback={ role === 'alert' ? feedback : undefined }
					tour={ tour }
				/>
			) : null }
			{ questionSlotRef && (
				<div
					role="region"
					aria-label={ __( 'Questions' ) }
					className={ styles.questionSlot }
					data-question-slot
					ref={ questionSlotRef }
				/>
			) }
		</div>
	);
}
