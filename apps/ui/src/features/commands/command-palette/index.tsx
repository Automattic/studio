import { SquarePenIcon } from '@studio/ds/icons';
import { useParams, useRouter } from '@tanstack/react-router';
import {
	hasDefaultChannel,
	useOpenOrganizationChat,
} from '@/data/queries/use-organization-channels';
import {
	useCachedSiteConversation,
	useConversationChannel,
} from '@/data/queries/use-site-conversations';
import { errorMessage, toast } from '@/data/app-messages';
import { useOpenSite, useRevealSiteChat } from '@/data/use-open-site';
import { replaceOpenDialogs } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useEffectEvent } from 'react';
import { useConnector } from '@/data/core';
import { useChatConfirmationCommand } from '@/data/queries/use-chat-confirmation-command';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useCopyText } from '@/data/host/use-copy-text';
import { setCommandPaletteOpen, useCommandPaletteOpen } from '@/data/use-command-palette';
import { useOpenHeaderPanel } from '@/data/use-open-header-panel';
import { useOpenSettings } from '@/data/use-open-settings';
import { useSessionUIDispatch, useSessionPreviewUI } from '@/data/use-session-ui';
import { setAnnotating, useSiteAnnotations } from '@/features/annotations';
import { useChatActions } from '@/features/chats';
import { getPreviewCommands, getSiteCommands } from '@/features/commands/site-commands';
import { getChatCommands, getSiteNavigationCommands } from '@/features/commands/studio-commands';
import { useAppCommands } from '@/features/commands/use-app-commands';
import { useSettingCommands } from '@/features/commands/use-setting-commands';
import { usePublishEntryNeedsInput } from '@/features/site-delivery';
import {
	useSiteActions,
	useOpenInDestinations,
	useSiteManagementActions,
	getSiteUrl,
} from '@/features/sites';
import { isShortcut } from '@/lib/keyboard';
import { PaletteDialog, type PaletteProps } from './palette-dialog';
import type { AiSessionSummary, SiteDetails } from '@/data/core';

/**
 * ⌘K (Ctrl+K elsewhere) searches sites, chats and the commands for the current
 * site and chat.
 */
export function CommandPalette( {
	site,
	session,
	panelShown,
	draftSiteId,
	threadSite,
}: {
	site?: SiteDetails;
	session?: AiSessionSummary;
	panelShown?: boolean;
	draftSiteId?: string;
	threadSite?: SiteDetails;
} ) {
	const open = useCommandPaletteOpen();
	const dispatch = useSessionUIDispatch();
	const { command: confirmationCommand } = useChatConfirmationCommand( session, draftSiteId );
	const multiplayer = useUserPreferences().data?.multiplayer;
	const connector = useConnector();
	const router = useRouter();
	const { siteId, conversationId } = useParams( { strict: false } );
	const conversation = useCachedSiteConversation( siteId, conversationId );
	const openChat = useOpenOrganizationChat();
	const revealChat = useRevealSiteChat();
	const previewSite = conversationId ? threadSite : undefined;
	const { sites, ...appCommands } = useAppCommands( site?.id ?? previewSite?.id );
	const annotations = useSiteAnnotations( previewSite?.id );
	const live = threadSite?.liveRemote;
	const { channel } = useConversationChannel(
		previewSite,
		conversationId ?? '',
		conversation?.channelId
	);
	const nativeChannel = live && ( conversation?.channelId ?? channel?.id );
	const canStartThread = !! nativeChannel || connector.capabilities.localMachine;
	const newThread = () => {
		if ( ! canStartThread ) return;
		const { href } = router.state.location;
		const target = session?.channelId || ! hasDefaultChannel( threadSite ) ? undefined : threadSite;
		void ( async () => {
			if ( live && nativeChannel && siteId ) {
				const { id } = ( await connector.runSitesAction( live.provider, 'newChannelThread', {
					site: String( live.site.id ),
					channel: nativeChannel,
				} ) ) as { id: string };
				if ( router.state.location.href !== href ) return;
				revealChat( siteId );
				await router.navigate( {
					to: '/sites/$siteId/conversations/$conversationId',
					params: { siteId, conversationId: id },
				} );
			} else {
				const sessionId = await openChat( session?.channelId, false, target );
				if ( router.state.location.href !== href ) return;
				if ( target ) revealChat( target.id );
				await router.navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
			}
		} )().catch( ( error ) =>
			toast.error( __( 'Couldn’t start a thread' ), { description: errorMessage( error ) } )
		);
	};
	const onNewThread = useEffectEvent( () => replaceOpenDialogs( newThread ) );
	useEffect( () => {
		if ( multiplayer ) return connector.onNewChat( () => onNewThread() );
	}, [ connector, multiplayer ] );
	const commands = [
		...( multiplayer && canStartThread
			? [
					{
						id: 'new-thread',
						group: 'quick' as const,
						label: __( 'New thread' ),
						icon: SquarePenIcon,
						run: newThread,
					},
			  ]
			: [] ),
		...appCommands.commands,
		...( open && previewSite && panelShown && ! site
			? getPreviewCommands(
					previewSite,
					annotations.active,
					() => dispatch( { type: 'preview/reload' } ),
					( active ) => setAnnotating( previewSite.id, active )
			  )
			: [] ),
	];

	// Takes the place of a replaceable dialog (Settings, Add site); other dialogs keep ⌘K.
	useEffect( () => {
		const onKeyDown = ( event: KeyboardEvent ) => {
			if ( event.defaultPrevented || event.repeat || ! isShortcut( event, 'k' ) ) {
				return;
			}
			if ( open ) {
				event.preventDefault();
				setCommandPaletteOpen( false );
			} else if ( replaceOpenDialogs( () => setCommandPaletteOpen( true ) ) ) {
				event.preventDefault();
			}
		};
		document.addEventListener( 'keydown', onKeyDown );
		return () => document.removeEventListener( 'keydown', onKeyDown );
	}, [ open ] );

	if ( open === 'chats' ) {
		return (
			<PaletteDialog
				open
				onOpenChange={ setCommandPaletteOpen }
				commands={ appCommands.commands
					.filter( ( command ) => command.group === 'chats' )
					.map( ( command ) => ( { ...command, searchOnly: false } ) ) }
				chats={ appCommands.chats }
				scope={ {
					searchLabel: __( 'Search chats' ),
					listLabel: __( 'Chats' ),
					emptyLabel: __( 'No matching chats' ),
				} }
			/>
		);
	}
	if ( open === 'sites' ) return <SitePalette sites={ sites } />;
	if ( typeof open === 'object' ) {
		return <SitePalette key={ open.sectionId } sectionId={ open.sectionId } sites={ sites } />;
	}
	const palette: PaletteWithChatProps = {
		...appCommands,
		session,
		open,
		onOpenChange: setCommandPaletteOpen,
		commands: confirmationCommand
			? [
					...commands,
					{
						...confirmationCommand,
						id: 'chat-confirmations',
						group: 'commands',
						scope: 'chat',
						keywords: [ __( 'Site confirmations' ) ],
					},
			  ]
			: commands,
	};
	return site ? (
		<SiteCommands key={ site.id } site={ site } panelShown={ panelShown } { ...palette } />
	) : (
		<PaletteWithChatCommands { ...palette } />
	);
}

function SitePalette( { sites, sectionId }: { sites: SiteDetails[]; sectionId?: string } ) {
	const openSite = useOpenSite();
	const { data: preferences } = useUserPreferences();
	const section = preferences?.sidebarSections?.find( ( item ) => item.id === sectionId );
	const members = new Set( section?.siteIds );
	const scopedSites = sectionId ? sites.filter( ( site ) => members.has( site.id ) ) : sites;
	return (
		<PaletteDialog
			open
			onOpenChange={ setCommandPaletteOpen }
			commands={ getSiteNavigationCommands( scopedSites, openSite ) }
			chats={ [] }
			scope={ {
				searchLabel: section?.name
					? sprintf( __( 'Search sites in %s' ), section.name )
					: __( 'Search sites' ),
				listLabel: section?.name ?? __( 'Sites' ),
				emptyLabel: __( 'No matching sites' ),
			} }
		/>
	);
}

function SiteCommands( {
	site,
	panelShown,
	commands,
	...palette
}: PaletteWithChatProps & {
	site: SiteDetails;
	panelShown?: boolean;
} ) {
	const openSettings = useOpenSettings();
	const connector = useConnector();
	const { copy: copySiteUrl } = useCopyText( getSiteUrl( site ) );
	const actions = useSiteActions( site );
	const destinations = useOpenInDestinations( site );
	const manage = useSiteManagementActions( site, {
		onDelete: actions.openDelete,
		onImport: actions.openImport,
	} );
	const preview = useSessionPreviewUI();
	const dispatch = useSessionUIDispatch();
	const openHeaderPanel = useOpenHeaderPanel();
	const publishNeedsInput = usePublishEntryNeedsInput( site.id );
	const annotations = useSiteAnnotations( site.id );
	const settingCommands = useSettingCommands( 'site', site );
	const multiplayer = useUserPreferences().data?.multiplayer;
	const onNewChat = useEffectEvent( () => replaceOpenDialogs( actions.newChat ) );
	useEffect( () => {
		if ( ! multiplayer ) return connector.onNewChat( () => onNewChat() );
	}, [ connector, multiplayer ] );

	const siteCommands = getSiteCommands( {
		site,
		panelShown: panelShown ?? preview.open,
		annotating: annotations.active,
		actions,
		destinations,
		manage,
		settingCommands,
		openSettings,
		openHeaderPanel,
		publishNeedsInput,
		newChat: multiplayer ? undefined : actions.newChat,
		reloadPreview: () => dispatch( { type: 'preview/reload' } ),
		annotate: ( active ) => setAnnotating( site.id, active ),
		copyUrl: async () => {
			if ( await copySiteUrl() )
				toast.success( __( 'Site link copied' ), { id: 'clipboard-success' } );
		},
	} );

	const props = {
		...palette,
		commands: [
			...commands,
			...siteCommands.map( ( command ) =>
				command.group === 'commands' ? { ...command, scope: 'site' as const } : command
			),
		],
	};
	return (
		<>
			<PaletteWithChatCommands { ...props } />
			{ actions.dialogs }
		</>
	);
}

type PaletteWithChatProps = PaletteProps & { session?: AiSessionSummary };

function PaletteWithChatCommands( { session, ...palette }: PaletteWithChatProps ) {
	return session && ! session.archived ? (
		<ChatCommands key={ session.id } session={ session } { ...palette } />
	) : (
		<PaletteDialog { ...palette } />
	);
}

function ChatCommands( {
	session,
	commands,
	...palette
}: PaletteProps & { session: AiSessionSummary } ) {
	const actions = useChatActions( session );
	return (
		<>
			<PaletteDialog
				{ ...palette }
				commands={ [ ...commands, ...getChatCommands( session, actions ) ] }
			/>
			{ actions.renameDialog }
		</>
	);
}
