import { Button, MarqueeLabel } from '@studio/ds';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';
import type { ReactNode } from 'react';

export interface ComposerNotice {
	message: string;
	action?: { label: string; onClick: () => void; ariaLabel?: string };
}

export function NoticeTabRow( {
	message,
	action,
	feedback,
	role,
}: ComposerNotice & { feedback?: SubmitFeedback; role?: 'alert' } ) {
	return (
		<div
			className={ styles.noticeContent }
			role={ role }
			data-marquee-row
			data-feedback={ feedback ?? undefined }
		>
			<MarqueeLabel>{ message }</MarqueeLabel>
			{ action ? (
				<Button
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
	children,
}: {
	notice?: ComposerNotice;
	feedback: SubmitFeedback;
	children?: ReactNode;
} ) {
	return (
		<div className={ styles.notice } data-feedback={ notice ? feedback ?? undefined : undefined }>
			{ children }
			{ notice ? <NoticeTabRow { ...notice } role="alert" feedback={ feedback } /> : null }
		</div>
	);
}
