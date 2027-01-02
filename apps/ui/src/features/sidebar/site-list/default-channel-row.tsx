import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { useConnector, type SiteDetails, type AiSessionSummary } from '@/data/core';
import { ChannelActions } from '@/features/chats';
import { errorMessage, toast } from '@/data/app-messages';
import { SidebarIconButton, SidebarMenu, SidebarMenuLabel } from '@studio/ds';
import { SquarePenIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { ChatRow } from './chat-row';
import { ChannelRow } from './native-channel-row';
import styles from './style.module.css';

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
	site,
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
	site?: SiteDetails;
	main?: AiSessionSummary;
	threads: AiSessionSummary[];
	activeId?: string;
	expanded: boolean;
	onToggle: () => void;
	onSelect: () => Promise< void >;
	onNewThread: () => Promise< void >;
	onOpen?: () => void;
} ) {
	const active = !! main && main.id === activeId;
	const connector = useConnector();
	const hasBotSettings = ! site?.liveRemote && !! connector.getOrganizationChatMembers;
	return (
		<SidebarMenu className={ site ? styles.siteConversations : undefined } data-reorder-exclude>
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
					hasBotSettings ? (
						<ChannelActions local={ { general: true, site, name, newThread: onNewThread } } />
					) : (
						<SidebarIconButton
							icon={ <SquarePenIcon /> }
							label={ __( 'New thread' ) }
							onClick={ () =>
								void onNewThread().catch( ( error ) =>
									toast.error( __( 'Couldn’t start a thread' ), {
										description: errorMessage( error ),
									} )
								)
							}
						/>
					)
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
