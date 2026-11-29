import { Button, MarqueeLabel } from '@studio/ds';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';
import type { ReactNode } from 'react';

export interface ComposerNotice {
	message: string;
	action?: { label: string; onClick: () => void };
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
			{ notice ? (
				<div
					className={ styles.noticeContent }
					role="alert"
					data-marquee-row
					data-feedback={ feedback ?? undefined }
				>
					<MarqueeLabel>{ notice.message }</MarqueeLabel>
					{ notice.action ? (
						<Button
							size="composer-notice"
							shape="round"
							variant={ feedback ? 'destructive' : 'outline' }
							onClick={ notice.action.onClick }
						>
							{ notice.action.label }
						</Button>
					) : null }
				</div>
			) : null }
		</div>
	);
}
