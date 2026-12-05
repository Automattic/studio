import { Button, IconButton, MarqueeLabel } from '@studio/ds';
import { CreditBalanceIcon, XIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useOpenSettings } from '@/data/use-open-settings';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';
import type { ReactNode } from 'react';

export interface ComposerNotice {
	message: string;
	remainingCreditFraction?: number;
	onDismiss?: () => void;
	action?: { label: string; onClick: () => void; ariaLabel?: string };
}

export function NoticeTabRow( {
	message,
	remainingCreditFraction,
	action,
	onDismiss,
	feedback,
	quietAction = false,
	role,
}: ComposerNotice & {
	feedback?: SubmitFeedback;
	quietAction?: boolean;
	role?: 'alert' | 'status';
} ) {
	const openSettings = useOpenSettings();
	return (
		<div
			className={ styles.noticeContent }
			role={ role }
			data-marquee-row
			data-feedback={ feedback ?? undefined }
		>
			{ remainingCreditFraction !== undefined ? (
				<IconButton
					className={ styles.usageButton }
					shape="round"
					variant="muted-ghost"
					label={ __( 'View usage' ) }
					onClick={ () => openSettings( 'usage' ) }
					icon={
						<CreditBalanceIcon
							remainingFraction={ remainingCreditFraction }
							className={ styles.creditIcon }
						/>
					}
				/>
			) : null }
			<MarqueeLabel>{ message }</MarqueeLabel>
			{ action || onDismiss ? (
				<div className={ styles.actions }>
					{ action ? (
						<Button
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
		</div>
	);
}

// Queued messages and sending notices share the tab above the composer.
export function NoticeTab( {
	notice,
	feedback,
	hidden,
	children,
}: {
	notice?: ComposerNotice;
	feedback: SubmitFeedback;
	hidden?: boolean;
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
				/>
			) : null }
		</div>
	);
}
