import { useRouterState } from '@tanstack/react-router';
import { SessionView } from '@/features/chats/session-view';
import styles from './style.module.css';
import type { ReactNode } from 'react';

export function SiteWorkspace( {
	sessionId,
	siteId,
	headerStart,
	hideHeader,
	headerEndTarget,
	panelVisible,
}: {
	sessionId?: string;
	siteId: string;
	headerStart?: ReactNode;
	hideHeader?: boolean;
	headerEndTarget?: HTMLElement | null;
	panelVisible?: boolean;
} ) {
	const messageId = useRouterState( {
		select: ( state ) => ( state.location.search as { message?: string } ).message,
	} );
	return (
		<div className={ styles.root }>
			<div className={ styles.layer }>
				<SessionView
					key={ sessionId ?? siteId }
					sessionId={ sessionId }
					messageId={ messageId }
					siteId={ siteId }
					headerStart={ headerStart }
					hideHeader={ hideHeader }
					headerEndTarget={ headerEndTarget }
					panelVisible={ panelVisible }
				/>
			</div>
		</div>
	);
}
