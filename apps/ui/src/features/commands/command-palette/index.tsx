import { CloudIcon, GlobeIcon } from '@studio/ds/icons';
import { getLiveSiteDomain, isLiveSiteId, useWorkspaceSites } from '@/data/queries/use-live-sites';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useOpenSite } from '@/data/use-open-site';
import { replaceOpenDialogs } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useEffect, useEffectEvent } from 'react';
import { toast } from '@/data/app-messages';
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
import { getSiteCommands } from '@/features/commands/site-commands';
import { getChatCommands } from '@/features/commands/studio-commands';
import { useAppCommands } from '@/features/commands/use-app-commands';
import { useSettingCommands } from '@/features/commands/use-setting-commands';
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
}: {
	site?: SiteDetails;
	session?: AiSessionSummary;
	panelShown?: boolean;
	draftSiteId?: string;
} ) {
	const open = useCommandPaletteOpen();
	const appCommands = useAppCommands( site?.id );
	const { command: confirmationCommand } = useChatConfirmationCommand( session, draftSiteId );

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

	if ( open === 'sites' ) return <SitePalette />;
	if ( typeof open === 'object' ) {
		return <SitePalette key={ open.sectionId } sectionId={ open.sectionId } />;
	}
	const palette: PaletteProps = {
		...appCommands,
		open,
		onOpenChange: setCommandPaletteOpen,
		commands: confirmationCommand
			? [
					...appCommands.commands,
					{
						...confirmationCommand,
						id: 'chat-confirmations',
						group: 'commands',
						scope: 'chat',
						keywords: [ __( 'Site confirmations' ) ],
					},
			  ]
			: appCommands.commands,
	};
	return site ? (
		<SiteCommands
			key={ site.id }
			site={ site }
			session={ session }
			panelShown={ panelShown }
			{ ...palette }
		/>
	) : (
		<PaletteDialog { ...palette } />
	);
}

function SitePalette( { sectionId }: { sectionId?: string } ) {
	const sites = useWorkspaceSites();
	const openSite = useOpenSite();
	const { data: preferences } = useUserPreferences();
	const section = preferences?.sidebarSections?.find( ( item ) => item.id === sectionId );
	const members = new Set( section?.siteIds );
	const scopedSites = sectionId ? sites?.filter( ( site ) => members.has( site.id ) ) : sites;
	const commands = ( scopedSites ?? [] ).map( ( site ) => {
		const live = isLiveSiteId( site.id );
		const domain = site.customDomain || getLiveSiteDomain( site );
		const label = live ? getRemoteSiteName( site ) : site.name;
		return {
			id: 'site-' + site.id,
			group: 'sites' as const,
			label,
			description: label !== domain ? domain : undefined,
			icon: live ? CloudIcon : GlobeIcon,
			keywords: [ domain, site.url ?? '' ],
			run: () => openSite( site ),
		};
	} );
	return (
		<PaletteDialog
			open
			onOpenChange={ setCommandPaletteOpen }
			commands={ commands }
			chats={ [] }
			sitesOnly
			sectionName={ section?.name }
		/>
	);
}

function SiteCommands( {
	site,
	session,
	panelShown,
	commands,
	...palette
}: PaletteProps & {
	site: SiteDetails;
	session?: AiSessionSummary;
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
	const annotations = useSiteAnnotations( site.id );
	const settingCommands = useSettingCommands( 'site', site );
	const onNewChat = useEffectEvent( () => replaceOpenDialogs( actions.newChat ) );
	useEffect( () => connector.onNewChat( () => onNewChat() ), [ connector ] );

	const siteCommands = getSiteCommands( {
		site,
		panelShown: panelShown ?? preview.open,
		canAnnotate: connector.capabilities.annotatePreview,
		annotating: annotations.active,
		actions,
		destinations,
		manage,
		settingCommands,
		openSettings,
		openHeaderPanel,
		newChat: actions.newChat,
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
			{ session && ! session.archived ? (
				<ChatCommands key={ session.id } session={ session } { ...props } />
			) : (
				<PaletteDialog { ...props } />
			) }
			{ actions.dialogs }
		</>
	);
}

function ChatCommands( {
	session,
	commands,
	...palette
}: PaletteProps & { session: AiSessionSummary } ) {
	const actions = useChatActions( session, true );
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
