import { mentionPattern } from '@studio/agent/protocol/bot-mention';
import { getSiteBotId, isBotOnSite, STUDIO_BOT } from '@studio/common/sites/bots';
import {
	Menu,
	SidebarIconButton,
	SidebarMenu,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuRow,
} from '@studio/ds';
import { EllipsisVerticalIcon, PencilIcon, PlusIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useConnector, type SiteDetails } from '@/data/core';
import { readLastVisited } from '@/data/last-visited';
import { useOrganizationBots } from '@/data/queries/use-organization-bots';
import { useSiteAgents } from '@/data/queries/use-site-agents';
import { useSiteChatDraft } from '@/data/queries/use-site-chat-draft';
import { useConversationAgentsQuery } from '@/data/queries/use-site-conversations';
import { useOpenNewChat } from '@/data/use-open-site';
import { useOpenSettings } from '@/data/use-open-settings';
import { getComposerDraft, pendingComposerDraftSlot, saveComposerDraft } from '@/features/composer';
import { AgentAvatar } from '@/lib/agent-avatar';
import { SiteListGroup } from './sidebar-group';
import styles from './style.module.css';

interface Bot {
	id: string;
	name: string;
	icon?: string;
	sites?: string[];
}

function preferredSite( eligible: SiteDetails[], currentSiteId?: string ) {
	const byId = new Map( eligible.map( ( site ) => [ site.id, site ] ) );
	const visited = readLastVisited();
	for ( const id of [ currentSiteId, visited.siteId, ...( visited.siteOrder ?? [] ) ] ) {
		if ( id && byId.has( id ) ) return byId.get( id );
	}
	return eligible[ 0 ];
}

export function SidebarBots( {
	site,
	sites,
	currentSiteId,
	organizationSiteIds,
	onSiteOpen,
}: {
	site?: SiteDetails;
	sites: SiteDetails[];
	currentSiteId?: string;
	organizationSiteIds?: ReadonlySet< string >;
	onSiteOpen?: () => void;
} ) {
	const { localMachine } = useConnector().capabilities;
	const manage = ! site && localMachine;
	const home = useOrganizationBots( { enabled: manage } );
	const live = useConversationAgentsQuery( site );
	const query = site ? live : home;
	const homeBots = home.data ?? [];
	const bots: Bot[] = site
		? live.data ?? []
		: [
				homeBots.find( ( bot ) => bot.id === STUDIO_BOT.id ) ?? STUDIO_BOT,
				...homeBots.filter( ( bot ) => bot.id !== STUDIO_BOT.id ),
		  ];
	const localCopy =
		site && sites.find( ( item ) => ! item.liveRemote && organizationSiteIds?.has( item.id ) );
	const localAgents = useSiteAgents( localCopy );
	const liveDraft = useSiteChatDraft( site?.id );
	const openNewChat = useOpenNewChat();
	const openSettings = useOpenSettings();
	const choose = ( bot: Bot, siteId: string ) => {
		const draftKey = `site:${ siteId }`;
		const draft = getComposerDraft( draftKey );
		const name = bot.name.replace( /[\]\r\n]/g, ' ' ).slice( 0, 100 );
		const mention = `@[${ name }](bot:${ bot.id })`;
		const hasMention = Array.from( draft.text.matchAll( mentionPattern ) ).some(
			( [ , , type, id ] ) => type === 'bot' && id === bot.id
		);
		const text = hasMention ? draft.text : `${ mention } ${ draft.text }`;
		saveComposerDraft( draftKey, { ...draft, text } );
		pendingComposerDraftSlot.set( { draftKey, text } );
		if ( site?.id === siteId && liveDraft.get().siteAgent === null ) {
			liveDraft.update( { siteAgent: undefined } );
		}
		onSiteOpen?.();
		void openNewChat( siteId );
	};

	return (
		<SiteListGroup
			id="bots"
			title={ __( 'Bots' ) }
			action={
				manage && (
					<SidebarIconButton
						icon={ <PlusIcon /> }
						label={ __( 'Add bot' ) }
						onClick={ () => openSettings( 'bots', undefined, 'add-bot' ) }
					/>
				)
			}
		>
			{ ( manage || site ) && query.isPending && (
				<p className={ styles.empty } role="status">
					{ __( 'Loading bots…' ) }
				</p>
			) }
			{ query.isError && (
				<p className={ styles.empty } role="status">
					{ __( 'Couldn’t load bots' ) }
				</p>
			) }
			<SidebarMenu>
				{ bots.map( ( bot ) => {
					const localAgent = localAgents?.find( ( agent ) => agent.id === bot.id );
					const eligible = site
						? localCopy && localAgent
							? [ site, localCopy ]
							: [ site ]
						: sites.filter( ( item ) => ! item.liveRemote && isBotOnSite( bot, item.id ) );
					const target = preferredSite( eligible, currentSiteId );
					const mention =
						localCopy && localAgent && target === localCopy
							? { ...localAgent, id: getSiteBotId( localCopy.id, localAgent.id ) }
							: bot;
					return (
						<SidebarMenuItem key={ bot.id }>
							<SidebarMenuRow>
								<SidebarMenuButton
									disabled={ ! target }
									onClick={ () => target && choose( mention, target.id ) }
								>
									<AgentAvatar name={ bot.name } icon={ bot.icon } />
									<SidebarMenuLabel>{ bot.name }</SidebarMenuLabel>
								</SidebarMenuButton>
								{ manage && (
									<SidebarMenuActions data-show-on-hover>
										<Menu.Root>
											<Menu.Trigger
												render={
													<SidebarIconButton
														icon={ <EllipsisVerticalIcon /> }
														label={ sprintf( __( 'Actions for %s' ), bot.name ) }
													/>
												}
											/>
											<Menu.Popup align="end">
												<Menu.Item onClick={ () => openSettings( 'bots' ) }>
													<PencilIcon />
													{ __( 'Edit' ) }
												</Menu.Item>
											</Menu.Popup>
										</Menu.Root>
									</SidebarMenuActions>
								) }
							</SidebarMenuRow>
						</SidebarMenuItem>
					);
				} ) }
			</SidebarMenu>
		</SiteListGroup>
	);
}
