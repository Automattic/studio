import { Button, IconButton, MarqueeLabel } from '@studio/ds';
import { CircleAlertIcon, CreditBalanceIcon, CreditIcon, XIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useOpenSettings } from '@/data/use-open-settings';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';
import type { ComponentType, ReactNode } from 'react';

export interface ComposerNotice {
	message: string;
	icon?: ComponentType;
	tourReason?:
		| 'offline'
		| 'provider_error'
		| 'connect'
		| 'quota_error'
		| 'provider_blocked'
		| 'beta_access'
		| 'verify_email'
		| 'payment_method'
		| 'credits';
	tourTitle?: string;
	tourDescription?: string;
	creditIndicator?: number | 'purchased';
	onDismiss?: () => void;
	action?: { label: string; onClick: () => void; ariaLabel?: string };
	// A dialog the action opens, kept mounted with the notice.
	dialog?: ReactNode;
}

export function NoticeTabRow( {
	message,
	icon: Icon = CircleAlertIcon,
	creditIndicator,
	action,
	onDismiss,
	feedback,
	role,
	tour = false,
	tourReason,
	tourTitle,
	tourDescription,
	dialog,
}: ComposerNotice & {
	feedback?: SubmitFeedback;
	role?: 'alert' | 'status';
	tour?: boolean;
} ) {
	const openSettings = useOpenSettings();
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
			{ creditIndicator !== undefined ? (
				<IconButton
					className={ styles.usageButton }
					shape="round"
					variant="muted-ghost"
					label={ __( 'View usage' ) }
					onClick={ () => openSettings( 'usage' ) }
					icon={
						creditIndicator === 'purchased' ? (
							<CreditIcon />
						) : (
							<CreditBalanceIcon
								remainingFraction={ creditIndicator }
								className={ styles.creditBalanceIcon }
							/>
						)
					}
				/>
			) : (
				<Icon />
			) }
			<MarqueeLabel>{ text }</MarqueeLabel>
			{ action || onDismiss ? (
				<div className={ styles.actions }>
					{ action ? (
						<Button
							data-tour={ tour ? 'composer' : undefined }
							{ ...tourProps }
							shape={ role ? 'round' : undefined }
							variant={ feedback ? 'destructive' : 'outline' }
							aria-label={ action.ariaLabel }
							onClick={ action.onClick }
						>
							{ action.label }
						</Button>
					) : null }
					{ onDismiss ? (
						<IconButton
							className={ styles.dismissButton }
							shape="round"
							variant="muted-ghost"
							label={
								creditIndicator !== undefined ? __( 'Dismiss credit notice' ) : __( 'Close' )
							}
							tooltipLabel={ __( 'Close' ) }
							icon={ <XIcon /> }
							onClick={ onDismiss }
						/>
					) : null }
				</div>
			) : null }
			{ dialog }
		</div>
	);
}

// Queued messages and sending notices share the tab above the composer.
export function NoticeTab( {
	notice,
	role,
	feedback,
	hidden,
	tour = false,
	children,
}: {
	notice?: ComposerNotice;
	role: 'alert' | 'status';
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
			data-feedback={ notice ? feedback ?? undefined : undefined }
		>
			{ children }
			{ notice ? (
				<NoticeTabRow { ...notice } role={ role } feedback={ feedback } tour={ tour } />
			) : null }
		</div>
	);
}
