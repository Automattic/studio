import { siteIcons } from '@/data/site-environment';
import { __ } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useLayoutEffect, useRef } from 'react';
import { ChatPreview } from '../chat-preview';
import conversation from './conversation/style.module.css';
import { StartingActivity } from './conversation/trace';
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
	const scrollRef = useRef< HTMLDivElement >( null );
	useLayoutEffect( () => {
		const viewport = scrollRef.current;
		if ( viewport ) viewport.scrollTop = viewport.scrollHeight;
	}, [ prompt, status ] );

	return (
		<main className={ styles.standalone }>
			<SessionFrame
				scrollRef={ scrollRef }
				header={
					<header className={ styles.header }>
						<siteIcons.preview />
						<span className={ styles.headerSite }>{ name || __( 'My new site' ) }</span>
					</header>
				}
			>
				<div className={ clsx( styles.column, styles.conversationSpacing, conversation.root ) }>
					<ChatPreview prompt={ prompt } />
					<StartingActivity label={ status } />
				</div>
			</SessionFrame>
		</main>
	);
}
