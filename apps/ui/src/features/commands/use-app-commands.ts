import { usePanelCommand } from '@/data/use-panel-command';
import { findAiSessionOwnerSite } from '@studio/agent/protocol/sessions/owner-site';
import { useHasOpenDialog } from '@studio/ds';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useEffect, useMemo, useState } from 'react';
import { toast } from '@/data/app-messages';
import { useColorScheme } from '@/data/host/use-color-scheme';
import { useWorkspaceSites } from '@/data/queries/use-live-sites';
import { useSessions } from '@/data/queries/use-sessions';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { useOpenFeedback } from '@/data/use-open-feedback';
import { useOpenSettings } from '@/data/use-open-settings';
import { useOpenSite, useRevealSiteChat } from '@/data/use-open-site';
import { useSidebarOpen, useToggleSidebar } from '@/data/use-sidebar-collapsed';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { getAppCommands, getPaletteChats } from '@/features/commands/studio-commands';
import { useSettingCommands } from '@/features/commands/use-setting-commands';
import { useCollapseAll } from '@/features/sidebar';
import { useOpenAddSite } from '@/features/sites';
import { useConnector, type SiteDetails } from '@/data/core';

const NO_SITES: SiteDetails[] = [];

// The commands available everywhere: sites, chats, settings and the app's own.
export function useAppCommands( siteId?: string ) {
	const connector = useConnector();
	const panelCommand = usePanelCommand( siteId );
	const navigate = useNavigate();
	const openSettings = useOpenSettings();
	const openAddSite = useOpenAddSite();
	const sites = useWorkspaceSites() ?? NO_SITES;
	const { data: sessions = [] } = useSessions();
	const openSite = useOpenSite();
	const revealChat = useRevealSiteChat();
	const runLayoutTransition = useUserWorkspaceLayoutTransition();
	const sidebarOpen = useSidebarOpen();
	const toggleSidebar = useToggleSidebar();
	const hasOpenDialog = useHasOpenDialog();
	const [ pendingSidebarToggle, setPendingSidebarToggle ] = useState( false );
	useEffect( () => {
		if ( ! pendingSidebarToggle || hasOpenDialog ) return;
		setPendingSidebarToggle( false );
		toggleSidebar?.();
	}, [ pendingSidebarToggle, hasOpenDialog, toggleSidebar ] );
	const colorScheme = useColorScheme();
	const savePreferences = useSaveUserPreferences();
	const collapseAll = useCollapseAll();
	const settingCommands = useSettingCommands( 'studio' );
	const openFeedback = useOpenFeedback();

	const multiplayer = useUserPreferences().data?.multiplayer;
	const chats = useMemo(
		() => getPaletteChats( sessions, sites, multiplayer ),
		[ sessions, sites, multiplayer ]
	);
	const commands = getAppCommands( {
		sites,
		chats,
		colorScheme,
		sidebarOpen,
		panelCommand,
		settingCommands,
		guestLogin: connector.capabilities.guest
			? ( signup ) => void connector.authenticate( signup )
			: undefined,
		openAddSite: () => openAddSite(),
		openSettings: () => openSettings(),
		openSite,
		openChat: ( session ) => {
			const owner = findAiSessionOwnerSite( sites, session );
			runLayoutTransition(
				() => {
					if ( owner ) revealChat( owner.id );
					return navigate( { to: '/sessions/$sessionId', params: { sessionId: session.id } } );
				},
				owner?.id
			);
		},
		savePreferences: ( preferences ) =>
			savePreferences.mutate( preferences, {
				onError: () => toast.error( __( 'Couldn’t save your settings' ) ),
			} ),
		toggleSidebar: toggleSidebar && ( () => setPendingSidebarToggle( true ) ),
		openFeedback,
		collapseAll,
	} );
	return { commands, chats, sites };
}
