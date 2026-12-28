import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { SidebarMenu } from '@studio/ds';
import { ChatRow } from './chat-row';
import { ChannelRow } from './native-channel-row';
import styles from './style.module.css';
import type { AiSessionSummary } from '@/data/core';

export function DefaultChannelRow( {
	name,
	main,
	threads,
	activeId,
	expanded,
	onToggle,
	onSelect,
	onOpen,
}: {
	name: string;
	main?: AiSessionSummary;
	threads: AiSessionSummary[];
	activeId?: string;
	expanded: boolean;
	onToggle: () => void;
	onSelect: () => Promise< void >;
	onOpen?: () => void;
} ) {
	const active = !! main && main.id === activeId;
	const activity = useSiteAgentActivity( [
		...( main ? [ main.id ] : [] ),
		...threads.map( ( chat ) => chat.id ),
	] );
	return (
		<SidebarMenu className={ styles.siteConversations } data-reorder-exclude>
			<ChannelRow
				name={ name }
				active={ active }
				activeId={ activeId }
				threads={ threads }
				expanded={ expanded }
				onToggle={ onToggle }
				since={ 0 }
				includeOlder
				working={ activity !== 'idle' }
				unread={ main?.unread && ! active }
				isThreadUnread={ ( thread ) => !! thread.unread }
				onSelect={ onSelect }
				renderThread={ ( thread ) => (
					<ChatRow
						key={ thread.id }
						session={ thread }
						active={ activeId === thread.id }
						nested
						onOpen={ onOpen }
					/>
				) }
			/>
		</SidebarMenu>
	);
}
