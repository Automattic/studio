import { AgentAvatar } from '@/lib/agent-avatar';
import styles from './style.module.css';
import type { ComponentProps } from 'react';

export const BotAvatar = ( props: ComponentProps< typeof AgentAvatar > ) => (
	<span className={ styles.botAvatar }>
		<AgentAvatar { ...props } />
	</span>
);
