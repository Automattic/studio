import { aiSessionBelongsToSite } from '@studio/agent/protocol/sessions/owner-site';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { Tooltip, TooltipContent, TooltipTrigger, Menu, Button } from '@studio/ds';
import {
	ChevronDownIcon,
	ExportIcon,
	ExternalLinkIcon,
	ChatIcon,
	ChatOffIcon,
	GlobeIcon,
	SettingsIcon,
	SquarePenIcon,
	PinIcon,
	PlusIcon,
	PencilIcon,
	SlidersVerticalIcon,
	PlayIcon,
	CircleStopIcon,
	SquareIcon,
	UnpinIcon,
} from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { useContext, useId, useRef, useState } from 'react';
import { useSessionsBusy } from '@/data/agent-runs/use-agent-run';
import { useConnector } from '@/data/core';
import { hasConnectedProvider, useAiSettings } from '@/data/queries/use-ai-settings';
import { useSessions } from '@/data/queries/use-sessions';
import { sitePinKey, useSidebarPins } from '@/data/queries/use-sidebar-pins';
import { useIsSiteBusy, useSites, useStopSite, useRestartSite } from '@/data/queries/use-sites';
import { useOpenSettings } from '@/data/use-open-settings';
import { PanelCommandContext } from '@/data/use-panel-command';
import { useSessionPreviewUI } from '@/data/use-session-ui';
import { useStartSiteWithChat } from '@/data/use-start-site-with-chat';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { SiteShareMenuItem } from '@/features/sharing';
import { DeleteSiteDialog } from '@/features/sites/delete-site-dialog';
import {
	ImportSiteDialog,
	IMPORT_FILE_ACCEPT,
	useSiteBackupImport,
} from '@/features/sites/import-site-dialog';
import { useOpenInDestinations } from '@/features/sites/open-in-menu/use-open-in-destinations';
import { getPhpMyAdminUnavailableReason } from '@/features/sites/phpmyadmin';
import { SiteToolMenuItems, useSiteToolActions } from '@/features/sites/site-tools';
import { useItemShortcuts } from '@/features/sites/use-item-shortcuts';
import {
	useSiteManagementActions,
	type SiteManagementAction,
	type SiteManagementActionId,
} from '@/features/sites/use-site-management-actions';
import { SitePublishMenu } from '@/features/sync';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

/** Why the sites can't be deleted yet, if they can't: deleting stops their chats and operations. */
export function useDeleteBlockedReason( sites: SiteDetails[], sitesBusy: boolean ) {
	const { data: sessions } = useSessions();
	const chatsBusy = useSessionsBusy(
		( sessions ?? [] )
			.filter( ( session ) => sites.some( ( site ) => aiSessionBelongsToSite( session, site ) ) )
			.map( ( session ) => session.id )
	);
	if ( chatsBusy ) {
		return __( 'Wait for active chats and queued prompts to finish.' );
	}
	return sitesBusy ? __( 'Wait for site operations to finish.' ) : undefined;
}

// State for the menu's dialogs, which outlive the menu that opens them, and
// the actions the menu shares with the command palette. `onStart` follows a
// start, as the sidebar row's start button opens the site it starts.
export function useSiteActions(
	site: SiteDetails,
	{ onOpen, onStart }: { onOpen?: () => void; onStart?: () => void } = {}
) {
	const connector = useConnector();
	const navigate = useNavigate();
	const openSettings = useOpenSettings();
	const preview = useSessionPreviewUI();
	const { data: sites } = useSites();
	const startSite = useStartSiteWithChat();
	const stopSite = useStopSite();
	const restartSite = useRestartSite();
	const busy = useIsSiteBusy( site );
	const { isPinned, togglePin } = useSidebarPins();
	const [ deleteOpen, setDeleteOpen ] = useState( false );
	const importInputRef = useRef< HTMLInputElement >( null );
	const backupImport = useSiteBackupImport( site );
	const running = ( sites ?? [] ).filter( ( candidate ) => candidate.running );
	const othersRunning = running.filter( ( candidate ) => candidate.id !== site.id );

	const openSiteSettings = ( focus?: string ) => {
		onOpen?.();
		void connector.trackEvent( TRACKS_EVENTS.PANEL_OPENED, { panel: 'settings' } );
		openSettings( 'site', site.id, focus );
	};
	const rename = () => openSiteSettings( 'site-name' );
	const togglePinned = () => togglePin( sitePinKey( site.id ) );
	const toggleRunning = () => {
		if ( site.running ) {
			stopSite.mutate( site.id );
			return;
		}
		startSite.mutate( site.id );
		onStart?.();
	};
	const shortcuts = useItemShortcuts( {
		rename,
		pin: togglePinned,
		lifecycle: busy ? undefined : toggleRunning,
	} );

	const toolActions = useSiteToolActions( site );
	const runLayoutTransition = useUserWorkspaceLayoutTransition( site.id );

	return {
		site,
		busy,
		running,
		othersRunning,
		shortcuts,
		newChat: () => {
			onOpen?.();
			runLayoutTransition( () => {
				preview.setChatHidden( false, site.id );
				return navigate( { to: '/sites/$siteId/new', params: { siteId: site.id } } );
			} );
		},
		openSiteSettings: () => openSiteSettings(),
		rename,
		pinned: isPinned( sitePinKey( site.id ) ),
		togglePin: togglePinned,
		toggleRunning,
		stop: ( stopping: SiteDetails[] ) =>
			stopping.forEach( ( candidate ) => stopSite.mutate( candidate.id ) ),
		restart: () => restartSite.mutate( site.id ),
		...toolActions,
		openImport: () => importInputRef.current?.click(),
		openDelete: () => setDeleteOpen( true ),
		dialogs: (
			<>
				<input
					ref={ importInputRef }
					type="file"
					hidden
					accept={ IMPORT_FILE_ACCEPT }
					data-testid="import-backup-file"
					onChange={ ( event ) => {
						backupImport.selectFile( event.target.files?.[ 0 ] );
						// Lets the same file be picked again after a cancel or a failure.
						event.target.value = '';
					} }
				/>
				<ImportSiteDialog
					site={ site }
					validationError={ backupImport.validationError }
					onClearValidationError={ backupImport.clearValidationError }
					file={ backupImport.file }
					open={ backupImport.isConfirming }
					onCancel={ backupImport.cancel }
					onConfirm={ () => void backupImport.confirm() }
				/>
				<DeleteSiteDialog sites={ [ site ] } open={ deleteOpen } onOpenChange={ setDeleteOpen } />
			</>
		),
	};
}

export type SiteActions = ReturnType< typeof useSiteActions >;

export function SiteMenuItems( {
	actions,
	current = false,
	inSidebar = false,
	sectionMenu,
	closeMenu,
}: {
	actions: SiteActions;
	// The menu of the current site, which ⌥⌘S starts or stops.
	current?: boolean;
	inSidebar?: boolean;
	sectionMenu?: React.ReactNode;
	closeMenu: () => void;
} ) {
	const { site, busy, running, othersRunning } = actions;
	const { capabilities } = useConnector();
	const openSettings = useOpenSettings();
	const stopLabel = useRef< HTMLSpanElement >( null );
	const { data: aiSettings } = useAiSettings();
	const providerConnected = hasConnectedProvider( aiSettings );
	const panel = useContext( PanelCommandContext );
	const chatPanel = panel?.siteId === site.id ? panel : undefined;
	const destinations = useOpenInDestinations( site );
	const admin = destinations.find( ( destination ) => destination.id === 'wp-admin' )!;
	const databaseReason = getPhpMyAdminUnavailableReason( site );
	const databaseReasonId = useId();
	const manage = Object.fromEntries(
		useSiteManagementActions( site, {
			onDelete: actions.openDelete,
			onImport: actions.openImport,
		} ).map( ( action ) => [ action.id, action ] )
	) as Record< SiteManagementActionId, SiteManagementAction >;
	const deleteBlocked = useDeleteBlockedReason( [ site ], busy );
	const lifecycleShortcut = current ? (
		<Menu.Shortcut>{ displayShortcut.primaryAlt( 's' ) }</Menu.Shortcut>
	) : null;

	const manageItem = ( action: SiteManagementAction, label = action.label, blocked = false ) => (
		<Menu.Item
			disabled={ action.disabled || blocked }
			destructive={ action.destructive }
			onClick={ action.run }
		>
			<action.icon />
			{ label }
		</Menu.Item>
	);

	return (
		<div className={ styles.items }>
			{ ! inSidebar && providerConnected ? (
				<>
					<Menu.Item onClick={ actions.newChat }>
						<SquarePenIcon />
						{ __( 'New chat' ) }
					</Menu.Item>
					{ chatPanel?.toggleChat && (
						<Menu.Item onClick={ chatPanel.toggleChat }>
							{ chatPanel.chatHidden ? <ChatIcon /> : <ChatOffIcon /> }
							{ chatPanel.chatHidden ? __( 'Show chat' ) : __( 'Hide chat' ) }
						</Menu.Item>
					) }
					<Menu.Separator />
				</>
			) : null }
			{ site.running ? null : (
				<Menu.Item disabled={ busy } onClick={ actions.toggleRunning }>
					<PlayIcon />
					{ __( 'Start' ) }
					{ lifecycleShortcut }
				</Menu.Item>
			) }
			{ site.running && running.length <= 1 ? (
				<Menu.Item disabled={ busy } onClick={ actions.toggleRunning }>
					<SquareIcon />
					{ __( 'Stop' ) }
					{ lifecycleShortcut }
				</Menu.Item>
			) : running.length > 1 ? (
				<Menu.SubmenuRoot>
					<Menu.SubmenuTrigger
						disabled={ busy }
						onClick={ ( event ) => {
							if ( site.running && event.target === stopLabel.current ) {
								event.preventBaseUIHandler();
								closeMenu();
								actions.toggleRunning();
							}
						} }
					>
						<SquareIcon />
						<span ref={ stopLabel } className={ site.running ? styles.stopLabel : undefined }>
							{ __( 'Stop' ) }
						</span>
					</Menu.SubmenuTrigger>
					<Menu.SubmenuPopup { ...actions.shortcuts }>
						{ site.running ? (
							<Menu.Item onClick={ actions.toggleRunning }>
								<SquareIcon />
								{ __( 'Stop site' ) }
								{ lifecycleShortcut }
							</Menu.Item>
						) : null }
						{ site.running && othersRunning.length ? (
							<Menu.Item onClick={ () => actions.stop( othersRunning ) }>
								<CircleStopIcon />
								{ __( 'Stop other sites' ) }
							</Menu.Item>
						) : null }
						{ running.length > 1 ? (
							<Menu.Item onClick={ () => actions.stop( running ) }>
								<CircleStopIcon />
								{ __( 'Stop all sites' ) }
							</Menu.Item>
						) : null }
					</Menu.SubmenuPopup>
				</Menu.SubmenuRoot>
			) : null }
			<Menu.SubmenuRoot>
				<Menu.SubmenuTrigger disabled={ busy }>
					<PlusIcon />
					{ __( 'Tools' ) }
				</Menu.SubmenuTrigger>
				<Menu.SubmenuPopup>
					<SiteToolMenuItems site={ site } actions={ actions } includeAdmin={ false } />
				</Menu.SubmenuPopup>
			</Menu.SubmenuRoot>
			<Menu.SubmenuRoot>
				<Menu.SubmenuTrigger>
					<ExternalLinkIcon />
					{ __( 'Open in' ) }
				</Menu.SubmenuTrigger>
				<Menu.SubmenuPopup>
					{ destinations
						.filter( ( destination ) => destination.id !== 'wp-admin' )
						.map( ( destination ) => (
							<Menu.Item
								key={ destination.id }
								disabled={ destination.disabled }
								aria-describedby={
									destination.id === 'phpmyadmin' && databaseReason ? databaseReasonId : undefined
								}
								onClick={ destination.open }
							>
								{ destination.logo }
								{ destination.label }
							</Menu.Item>
						) ) }
					{ databaseReason && (
						<p id={ databaseReasonId } className={ styles.databaseReason }>
							{ databaseReason }
						</p>
					) }
					{ capabilities.localMachine && (
						<>
							<Menu.Separator />
							<Menu.Item onClick={ () => openSettings( 'general', undefined, 'code-editor' ) }>
								<SettingsIcon />
								{ __( 'Change defaults…' ) }
							</Menu.Item>
						</>
					) }
				</Menu.SubmenuPopup>
			</Menu.SubmenuRoot>
			<Menu.Item disabled={ admin.disabled } onClick={ admin.open }>
				{ admin.logo }
				{ admin.label }
				<ExternalLinkIcon data-icon="inline-end" className={ styles.externalIndicator } />
			</Menu.Item>
			<Menu.Separator />
			<Menu.Item onClick={ actions.togglePin }>
				{ actions.pinned ? <UnpinIcon /> : <PinIcon /> }
				{ actions.pinned ? __( 'Unpin' ) : __( 'Pin' ) }
				<Menu.Shortcut>{ displayShortcut.primaryAlt( 'p' ) }</Menu.Shortcut>
			</Menu.Item>
			<Menu.Item onClick={ actions.rename }>
				<PencilIcon />
				{ __( 'Rename' ) }
				<Menu.Shortcut>{ displayShortcut.primaryAlt( 'r' ) }</Menu.Shortcut>
			</Menu.Item>
			{ manageItem( manage.duplicate ) }
			<Menu.Item onClick={ actions.openSiteSettings }>
				<SlidersVerticalIcon />
				{ __( 'Settings' ) }
			</Menu.Item>
			{ sectionMenu }
			<Menu.Separator />
			<SiteShareMenuItem site={ site } disabled={ busy } />
			{ ! inSidebar && <SitePublishMenu site={ site } /> }
			<Menu.SubmenuRoot>
				<Menu.SubmenuTrigger disabled={ manage.export.disabled && manage[ 'export-db' ].disabled }>
					<ExportIcon />
					{ __( 'Export' ) }
				</Menu.SubmenuTrigger>
				<Menu.SubmenuPopup>
					{ manageItem( manage.export, __( 'Export site' ) ) }
					{ manageItem( manage[ 'export-db' ] ) }
				</Menu.SubmenuPopup>
			</Menu.SubmenuRoot>
			<Menu.Separator />
			{ manageItem( manage.delete, __( 'Delete' ), !! deleteBlocked ) }
		</div>
	);
}

// The site's control in the top band.
export function SiteMenu( { site }: { site: SiteDetails } ) {
	const actions = useSiteActions( site );
	const [ menuOpen, setMenuOpen ] = useState( false );
	const label = __( 'Site menu' );
	return (
		<>
			<Menu.Root key={ site.id } open={ menuOpen } onOpenChange={ setMenuOpen } modal={ false }>
				<Tooltip>
					<Menu.Trigger
						render={
							<TooltipTrigger
								render={
									<Button
										variant="ghost"
										aria-label={ label }
										aria-busy={ actions.busy || undefined }
										className={ styles.trigger }
										{ ...actions.shortcuts }
										data-item-shortcuts-active="site"
									/>
								}
							/>
						}
					>
						<GlobeIcon data-icon="inline-start" />
						<span className={ styles.siteName }>{ site.name }</span>
						<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
					</Menu.Trigger>
					<TooltipContent side="bottom">{ label }</TooltipContent>
				</Tooltip>
				<Menu.Popup side="bottom" align="start" { ...actions.shortcuts }>
					<SiteMenuItems closeMenu={ () => setMenuOpen( false ) } actions={ actions } current />
				</Menu.Popup>
			</Menu.Root>
			{ actions.dialogs }
		</>
	);
}
