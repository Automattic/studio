import { aiSessionBelongsToSite } from '@studio/agent/protocol/sessions/owner-site';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { Tooltip, TooltipContent, TooltipTrigger, Menu, ToolbarButton } from '@studio/ds';
import {
	ChevronDownIcon,
	ExportIcon,
	ExternalLinkIcon,
	FlagIcon,
	SiteGlobeIcon,
	SettingsIcon,
	PlusIcon,
	PencilIcon,
	SlidersVerticalIcon,
	PlayIcon,
	CircleStopIcon,
	SquareIcon,
} from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { useId, useRef, useState } from 'react';
import { useSessionsBusy } from '@/data/agent-runs/use-agent-run';
import { useConnector } from '@/data/core';
import { hasConnectedProvider, useAiSettings } from '@/data/queries/use-ai-settings';
import { useSessions } from '@/data/queries/use-sessions';
import { sitePinKey, useSidebarPins } from '@/data/queries/use-sidebar-pins';
import {
	useIsSiteBusy,
	useSites,
	useStopSiteAction,
	useRestartSite,
} from '@/data/queries/use-sites';
import { useOpenSettings } from '@/data/use-open-settings';
import { useOpenNewChat } from '@/data/use-open-site';
import { useStartSiteWithChat } from '@/data/use-start-site-with-chat';
import { getSiteDisplayName } from '@/data/site-display-name';
import { SaveCheckpointDialog } from '@/features/checkpoints';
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
import { SiteAdminMenuItem, SiteChatMenuItems, SitePinMenuItem } from './shared-items';
import { HostedSiteMenuItems } from '../site-copy-menu';
import { useSiteSectionMenu } from '../site-section-menu';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { SettingsSectionId } from '@/data/settings-sections';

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
	const openNewChat = useOpenNewChat();
	const openSettings = useOpenSettings();
	const { data: sites } = useSites();
	const startSite = useStartSiteWithChat();
	const stopSite = useStopSiteAction();
	const restartSite = useRestartSite();
	const busy = useIsSiteBusy( site );
	const { isPinned, togglePin } = useSidebarPins();
	const [ deleteOpen, setDeleteOpen ] = useState( false );
	const [ saveCheckpointOpen, setSaveCheckpointOpen ] = useState( false );
	const importInputRef = useRef< HTMLInputElement >( null );
	const backupImport = useSiteBackupImport( site );
	const running = ( sites ?? [] ).filter( ( candidate ) => candidate.running );
	const othersRunning = running.filter( ( candidate ) => candidate.id !== site.id );

	const openSiteSettings = ( section: SettingsSectionId = 'site', focus?: string ) => {
		onOpen?.();
		void connector.trackEvent( TRACKS_EVENTS.PANEL_OPENED, { panel: 'settings' } );
		openSettings( section, site.id, focus );
	};
	const rename = () => openSiteSettings( 'site', 'site-name' );
	const togglePinned = () => togglePin( sitePinKey( site.id ) );
	const toggleRunning = () => {
		if ( site.running ) {
			stopSite( site.id );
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

	return {
		site,
		busy,
		running,
		othersRunning,
		shortcuts,
		newChat: () => {
			onOpen?.();
			openNewChat( site.id );
		},
		openSiteSettings: () => openSiteSettings(),
		rename,
		pinned: isPinned( sitePinKey( site.id ) ),
		togglePin: togglePinned,
		toggleRunning,
		stop: ( stopping: SiteDetails[] ) =>
			stopping.forEach( ( candidate ) => stopSite( candidate.id ) ),
		restart: () => restartSite.mutate( site.id ),
		...toolActions,
		openImport: () => importInputRef.current?.click(),
		openDelete: () => setDeleteOpen( true ),
		openSaveCheckpoint: () => setSaveCheckpointOpen( true ),
		openCheckpoints: () => openSiteSettings( 'site-checkpoints' ),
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
					file={ backupImport.file }
					open={ backupImport.isConfirming }
					onCancel={ backupImport.cancel }
					onConfirm={ () => void backupImport.confirm() }
				/>
				<DeleteSiteDialog sites={ [ site ] } open={ deleteOpen } onOpenChange={ setDeleteOpen } />
				<SaveCheckpointDialog
					site={ site }
					open={ saveCheckpointOpen }
					onOpenChange={ setSaveCheckpointOpen }
				/>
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
	const stopIconClassName = inSidebar ? styles.sidebarStopIcon : undefined;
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
			<SiteChatMenuItems
				siteId={ site.id }
				newChat={ ! inSidebar && providerConnected ? actions.newChat : undefined }
			/>
			{ ! site.running ? (
				<Menu.Item disabled={ busy } onClick={ actions.toggleRunning }>
					<PlayIcon />
					{ __( 'Start' ) }
					{ lifecycleShortcut }
				</Menu.Item>
			) : running.length <= 1 ? (
				<Menu.Item disabled={ busy } onClick={ actions.toggleRunning }>
					<SquareIcon className={ stopIconClassName } fill="currentColor" />
					{ __( 'Stop' ) }
					{ lifecycleShortcut }
				</Menu.Item>
			) : (
				<Menu.SubmenuRoot>
					<Menu.SubmenuTrigger
						disabled={ busy }
						onClick={ ( event ) => {
							if ( event.target === stopLabel.current ) {
								event.preventBaseUIHandler();
								closeMenu();
								actions.toggleRunning();
							}
						} }
					>
						<SquareIcon className={ stopIconClassName } fill="currentColor" />
						<span ref={ stopLabel } className={ styles.stopLabel }>
							{ __( 'Stop' ) }
						</span>
					</Menu.SubmenuTrigger>
					<Menu.SubmenuPopup { ...actions.shortcuts }>
						<Menu.Item onClick={ actions.toggleRunning }>
							<SquareIcon className={ stopIconClassName } fill="currentColor" />
							{ __( 'Stop site' ) }
							{ lifecycleShortcut }
						</Menu.Item>
						<Menu.Item onClick={ () => actions.stop( othersRunning ) }>
							<CircleStopIcon className={ stopIconClassName } />
							{ __( 'Stop other sites' ) }
						</Menu.Item>
						<Menu.Item onClick={ () => actions.stop( running ) }>
							<CircleStopIcon className={ stopIconClassName } />
							{ __( 'Stop all sites' ) }
						</Menu.Item>
					</Menu.SubmenuPopup>
				</Menu.SubmenuRoot>
			) }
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
			<SiteAdminMenuItem open={ admin.open } disabled={ admin.disabled } />
			{ capabilities.remoteChats && <HostedSiteMenuItems siteId={ site.id } /> }
			<Menu.Separator />
			<SitePinMenuItem pinned={ actions.pinned } togglePin={ actions.togglePin } />
			{ sectionMenu }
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
			<Menu.Separator />
			{ capabilities.checkpoints && (
				<Menu.SubmenuRoot>
					<Menu.SubmenuTrigger>
						<FlagIcon />
						{ __( 'Checkpoints' ) }
					</Menu.SubmenuTrigger>
					<Menu.SubmenuPopup>
						<Menu.Item onClick={ actions.openSaveCheckpoint }>
							<PlusIcon />
							{ __( 'Save checkpoint…' ) }
						</Menu.Item>
						<Menu.Item onClick={ actions.openCheckpoints }>
							<FlagIcon />
							{ __( 'View checkpoints' ) }
						</Menu.Item>
					</Menu.SubmenuPopup>
				</Menu.SubmenuRoot>
			) }
			<SiteShareMenuItem site={ site } disabled={ busy } />
			<SitePublishMenu site={ site } />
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
	const { sectionMenu, sectionDialog } = useSiteSectionMenu( site.id, actions.pinned );
	const [ menuOpen, setMenuOpen ] = useState( false );
	const label = __( 'Site menu' );
	const siteName = getSiteDisplayName( site.name );
	return (
		<>
			<Menu.Root key={ site.id } open={ menuOpen } onOpenChange={ setMenuOpen } modal={ false }>
				<Tooltip>
					<Menu.Trigger
						render={
							<TooltipTrigger
								render={
									<ToolbarButton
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
						<SiteGlobeIcon data-icon="inline-start" />
						<span className={ styles.siteName }>{ siteName }</span>
						<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
					</Menu.Trigger>
					<TooltipContent side="bottom">{ label }</TooltipContent>
				</Tooltip>
				<Menu.Popup aria-label={ siteName } { ...actions.shortcuts }>
					<SiteMenuItems
						closeMenu={ () => setMenuOpen( false ) }
						actions={ actions }
						current
						sectionMenu={ sectionMenu }
					/>
				</Menu.Popup>
			</Menu.Root>
			{ actions.dialogs }
			{ sectionDialog }
		</>
	);
}
