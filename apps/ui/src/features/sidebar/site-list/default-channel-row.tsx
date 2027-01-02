import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { SidebarIconButton, SidebarMenu, SidebarMenuLabel } from '@studio/ds';
import { SquarePenIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { ChatRow } from './chat-row';
import { ChannelRow } from './native-channel-row';
import styles from './style.module.css';
import type { AiSessionSummary } from '@/data/core';

function DefaultChannelLabel( { name, sessionIds }: { name: string; sessionIds: string[] } ) {
	const activity = useSiteAgentActivity( sessionIds );
	return (
		<SidebarMenuLabel className={ activity !== 'idle' ? 'studio-shimmer' : undefined }>
			{ name }
		</SidebarMenuLabel>
	);
}

export function DefaultChannelRow( {
	name,
	inSite,
	main,
	threads,
	activeId,
	expanded,
	onToggle,
	onSelect,
	onNewThread,
	onOpen,
}: {
	name: string;
	inSite: boolean;
	main?: AiSessionSummary;
	threads: AiSessionSummary[];
	activeId?: string;
	expanded: boolean;
	onToggle: () => void;
	onSelect: () => Promise< void >;
	onNewThread: () => void;
	onOpen?: () => void;
} ) {
	const active = !! main && main.id === activeId;
	return (
		<SidebarMenu className={ inSite ? styles.siteConversations : undefined } data-reorder-exclude>
			<ChannelRow
				name={ name }
				active={ active }
				activeId={ activeId }
				threads={ threads }
				expanded={ expanded }
				onToggle={ onToggle }
				since={ 0 }
				includeOlder
				renderLabel={ ( visible ) => (
					<DefaultChannelLabel
						name={ name }
						sessionIds={ [
							...( main ? [ main.id ] : [] ),
							...threads
								.filter( ( thread ) => ! visible.includes( thread ) )
								.map( ( { id } ) => id ),
						] }
					/>
				) }
				unread={ main?.unread && ! active }
				isThreadUnread={ ( thread ) => !! thread.unread }
				onSelect={ onSelect }
				actions={
					<SidebarIconButton
						icon={ <SquarePenIcon /> }
						label={ __( 'New thread' ) }
						onClick={ onNewThread }
					/>
				}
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
