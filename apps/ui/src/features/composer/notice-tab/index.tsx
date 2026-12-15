import { Button, IconButton, MarqueeLabel } from '@studio/ds';
import { CreditBalanceIcon, CreditIcon, XIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useOpenSettings } from '@/data/use-open-settings';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';
import type { ReactNode } from 'react';

export interface ComposerNotice {
	message: string;
	icon?: ReactNode;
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
	className,
	message,
	icon,
	creditIndicator,
	action,
	onDismiss,
	feedback,
	quietAction = false,
	role,
	tour = false,
	tourReason,
	tourTitle,
	tourDescription,
	dialog,
}: ComposerNotice & {
	className?: string;
	feedback?: SubmitFeedback;
	quietAction?: boolean;
	role?: 'alert' | 'status';
	tour?: boolean;
} ) {
	const openSettings = useOpenSettings();
	const tourProps = {
		'data-tour-blocked': tour || undefined,
		'data-tour-reason': tourReason,
		'data-tour-title': tourTitle,
		'data-tour-description': tourDescription ?? message,
	};
	return (
		<div
			className={ clsx( styles.noticeContent, className ) }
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
			) : null }
			{ icon }
			<MarqueeLabel>{ message }</MarqueeLabel>
			{ action || onDismiss ? (
				<div className={ styles.actions }>
					{ action ? (
						<Button
							data-tour={ tour ? 'composer' : undefined }
							{ ...tourProps }
							shape={ role ? 'round' : undefined }
							variant={ feedback ? 'destructive' : quietAction ? 'muted-ghost' : 'outline' }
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
							label={ __( 'Dismiss credit notice' ) }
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
	feedback,
	hidden,
	tour = false,
	children,
}: {
	notice?: ComposerNotice;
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
				<NoticeTabRow
					{ ...notice }
					role={ notice.onDismiss ? 'status' : 'alert' }
					feedback={ feedback }
					tour={ tour }
				/>
			) : null }
		</div>
	);
}
