import { CloudIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { ChatPreview } from '../chat-preview';
import conversation from './conversation/style.module.css';
import { ConnectingActivity } from './conversation/trace';
import { SessionFrame } from './session-frame';
import styles from './style.module.css';

export function PreviewStart( {
	prompt,
	name,
	status,
}: {
	prompt: string;
	name?: string;
	status: string;
} ) {
	return (
		<main style={ { height: '100dvh' } }>
			<SessionFrame
				header={
					<header className={ styles.header }>
						<CloudIcon />
						<span className={ styles.headerSite }>{ name || __( 'My new site' ) }</span>
					</header>
				}
			>
				<div className={ clsx( styles.column, styles.conversationSpacing, conversation.root ) }>
					<ChatPreview prompt={ prompt } />
					<ConnectingActivity label={ status } />
				</div>
			</SessionFrame>
		</main>
	);
}
