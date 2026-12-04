import { Button, MarqueeLabel } from '@studio/ds';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';
import type { ReactNode } from 'react';

export interface ComposerNotice {
	message: string;
	tourReason?:
		| 'offline'
		| 'provider_error'
		| 'connect'
		| 'quota_error'
		| 'provider_blocked'
		| 'beta_access'
		| 'payment_method'
		| 'credits';
	tourTitle?: string;
	tourDescription?: string;

	action?: { label: string; onClick: () => void; ariaLabel?: string };
}

export function NoticeTabRow( {
	message,
	action,
	feedback,
	role,
	tour = false,
	tourReason,
	tourTitle,
	tourDescription,
}: ComposerNotice & { feedback?: SubmitFeedback; role?: 'alert'; tour?: boolean } ) {
	const tourProps = {
		'data-tour-blocked': tour || undefined,
		'data-tour-reason': tourReason,
		'data-tour-title': tourTitle,
		'data-tour-description': tourDescription ?? message,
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
			<MarqueeLabel>{ message }</MarqueeLabel>
			{ action ? (
				<Button
					data-tour={ tour ? 'composer' : undefined }
					{ ...tourProps }
					shape="round"
					variant={ feedback ? 'destructive' : 'outline' }
					aria-label={ action.ariaLabel }
					onClick={ action.onClick }
				>
					{ action.label }
				</Button>
			) : null }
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
			hidden={ hidden }
			data-feedback={ notice ? feedback ?? undefined : undefined }
		>
			{ children }
			{ notice ? (
				<NoticeTabRow { ...notice } role="alert" feedback={ feedback } tour={ tour } />
			) : null }
		</div>
	);
}
