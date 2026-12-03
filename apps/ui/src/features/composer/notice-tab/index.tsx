import { Button, MarqueeLabel } from '@studio/ds';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';
import type { ReactNode } from 'react';

export interface ComposerNotice {
	message: string;
	walkthroughReason?:
		| 'offline'
		| 'provider_error'
		| 'connect'
		| 'quota_error'
		| 'provider_blocked'
		| 'beta_access'
		| 'payment_method'
		| 'credits';
	walkthroughTitle?: string;
	walkthroughDescription?: string;

	action?: { label: string; onClick: () => void; ariaLabel?: string };
}

export function NoticeTabRow( {
	message,
	action,
	feedback,
	role,
	walkthrough = false,
	walkthroughReason,
	walkthroughTitle,
	walkthroughDescription,
}: ComposerNotice & { feedback?: SubmitFeedback; role?: 'alert'; walkthrough?: boolean } ) {
	const walkthroughProps = {
		'data-walkthrough-blocked': walkthrough || undefined,
		'data-walkthrough-reason': walkthroughReason,
		'data-walkthrough-title': walkthroughTitle,
		'data-walkthrough-description': walkthroughDescription ?? message,
	};
	return (
		<div
			className={ styles.noticeContent }
			data-walkthrough={ walkthrough && ! action ? 'composer' : undefined }
			{ ...walkthroughProps }
			role={ role }
			data-marquee-row
			data-feedback={ feedback ?? undefined }
		>
			<MarqueeLabel>{ message }</MarqueeLabel>
			{ action ? (
				<Button
					data-walkthrough={ walkthrough ? 'composer' : undefined }
					{ ...walkthroughProps }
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
	walkthrough = false,
	children,
}: {
	notice?: ComposerNotice;
	feedback: SubmitFeedback;
	hidden?: boolean;
	walkthrough?: boolean;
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
				<NoticeTabRow
					{ ...notice }
					role="alert"
					feedback={ feedback }
					walkthrough={ walkthrough }
				/>
			) : null }
		</div>
	);
}
