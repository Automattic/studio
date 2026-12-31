import {
	IconButton,
	Menu,
	ThumbnailTooltip,
	Tabs,
	TabsList,
	TabsTrigger,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	VisuallyHidden,
} from '@studio/ds';
import { PlusIcon, XIcon } from '@studio/ds/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import { ariaKeyShortcut, displayShortcut } from '@wordpress/keycodes';
import { clsx } from 'clsx';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { showToast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { previewTabsKey, type PreviewTab } from '@/data/preview-tabs';
import { getEnvironmentLabel } from '@/data/site-environment';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { useIsSiteBusy } from '@/data/queries/use-sites';
import { useIsSiteRestarting } from '@/data/site-restarts';
import { getTerminalId } from '@/data/terminal-state';
import { usePreviewTabs, useSessionPreviewUI } from '@/data/use-session-ui';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { getSiteDisplayName } from '@/data/site-display-name';
import { getFileManager } from '@/features/sites/open-in-menu/get-file-manager';
import { useOpenInDestinations } from '@/features/sites/open-in-menu/use-open-in-destinations';
import { getPreviewRealm } from '@/features/sites/site-preview/address-bar';
import { TerminalStatusMark } from '@/features/sites/terminal-view';
import { resolvePreviewUrl } from '@/features/sites/site-preview/browser-state';
import { usePreviewOpenTracks } from '@/features/sites/site-preview/use-preview-open-tracks';
import { getSiteTool, SiteToolMenuItems, useSiteToolActions } from '@/features/sites/site-tools';
import { isDialogOpen, isShortcut } from '@/lib/keyboard';
import styles from './style.module.css';
import { useTabReorder } from './use-tab-reorder';
import type { SiteDetails } from '@/data/core';

function getTabTitle( tab: PreviewTab, siteName: string, live: boolean ) {
	if ( tab.name ) return tab.name;
	if ( tab.path === null ) return __( 'New tab' );
	if ( live ) return tab.title || siteName;
	const realm = getPreviewRealm( tab.path );
	if ( realm === 'frontend' ) return tab.title || siteName;
	if ( realm === 'admin' ) return getAdminScreenTitle( tab.title ) || getSiteTool( realm ).label;
	if ( realm === 'terminal' ) return tab.title || getSiteTool( realm ).label;
	return getSiteTool( realm ).label;
}

// wp-admin titles read "Screen ‹ Site name — WordPress"; keep only the screen.
function getAdminScreenTitle( title: string | null ) {
	return title?.split( ' ‹ ' )[ 0 ].trim() || null;
}

export function PreviewTabs( {
	site,
	liveUrl,
	path,
	onClosePanel,
}: {
	site: SiteDetails;
	liveUrl?: string;
	path: string;
	onClosePanel: () => void;
} ) {
	const connector = useConnector();
	const fileManager = getFileManager();
	const browser = useOpenInDestinations( site ).find( ( entry ) => entry.id === 'browser' )!;
	const siteId = site.id;
	const remoteLabel = getEnvironmentLabel( site.liveRemote?.site ) ?? __( 'Live site' );
	const live = !! liveUrl;
	const siteName = live ? getRemoteSiteName( site ) : getSiteDisplayName( site.name );
	const restarting = useIsSiteRestarting( site );
	const running = live || site.running || restarting;
	const busy = useIsSiteBusy( site );
	const preview = useSessionPreviewUI();
	const runLayoutTransition = useUserWorkspaceLayoutTransition( siteId );
	const trackOpen = usePreviewOpenTracks();
	const { workspace, add, select, closeMany, update } = usePreviewTabs(
		previewTabsKey( siteId, liveUrl ),
		path
	);
	const tools = useSiteToolActions( site, {
		liveUrl,
		onNavigate: add,
	} );
	const reorder = useTabReorder( {
		ids: workspace.tabs.map( ( tab ) => tab.id ),
		getLabel: ( id ) =>
			getTabTitle( workspace.tabs.find( ( tab ) => tab.id === id )!, siteName, live ),
		onReorder: ( ids ) =>
			update( ( current ) => {
				if (
					ids.length !== current.tabs.length ||
					ids.some( ( id ) => ! current.tabs.some( ( tab ) => tab.id === id ) )
				)
					return current;
				return {
					...current,
					tabs: ids.map( ( id ) => current.tabs.find( ( tab ) => tab.id === id )! ),
				};
			} ),
	} );
	const draggedTab = workspace.tabs.find( ( tab ) => tab.id === reorder.drag?.id );
	const dragSelected = draggedTab?.id === workspace.selectedId;
	const DragIcon = getSiteTool(
		! live && draggedTab?.path ? getPreviewRealm( draggedTab.path ) : 'frontend'
	).Icon;
	const list = useRef< HTMLDivElement >( null );
	const newTabButton = useRef< HTMLButtonElement >( null );
	useLayoutEffect( () => {
		const strip = list.current?.closest< HTMLElement >( '[data-slot="tabs"]' );
		if ( ! strip ) return;
		const rtl = getComputedStyle( strip ).direction === 'rtl';
		const updateFades = () => {
			const max = Math.max( 0, strip.scrollWidth - strip.clientWidth );
			const offset = Math.min( max, Math.max( 0, rtl ? -strip.scrollLeft : strip.scrollLeft ) );
			strip.toggleAttribute( 'data-overflow-left', ( rtl ? max - offset : offset ) > 1 );
			strip.toggleAttribute( 'data-overflow-right', ( rtl ? offset : max - offset ) > 1 );
		};
		const revealSelected = () => {
			if ( strip.closest( '[inert]' ) ) return;
			const selected = list.current?.querySelector< HTMLElement >( '[data-active]' );
			const viewport = strip.getBoundingClientRect();
			if ( selected && viewport.width ) {
				const tab = selected.getBoundingClientRect();
				const padding =
					Number.parseFloat( getComputedStyle( strip ).scrollPaddingInlineStart ) || 0;
				const inset = Math.max( 0, Math.min( padding, ( viewport.width - tab.width ) / 2 ) );
				if ( tab.width > viewport.width ) {
					strip.scrollLeft += rtl ? tab.right - viewport.right : tab.left - viewport.left;
				} else if ( tab.left < viewport.left + inset ) {
					strip.scrollLeft += tab.left - viewport.left - inset;
				} else if ( tab.right > viewport.right - inset ) {
					strip.scrollLeft += tab.right - viewport.right + inset;
				}
			}
			updateFades();
		};
		const observer = new ResizeObserver( revealSelected );
		observer.observe( strip );
		strip.addEventListener( 'scroll', updateFades, { passive: true } );
		revealSelected();
		return () => {
			observer.disconnect();
			strip.removeEventListener( 'scroll', updateFades );
		};
	}, [ running, workspace.selectedId, workspace.tabs.length ] );
	const { setOpen } = preview;
	useEffect( () => {
		const onKeyDown = ( event: KeyboardEvent ) => {
			if (
				event.defaultPrevented ||
				event.repeat ||
				! isShortcut( event, 't' ) ||
				isDialogOpen() ||
				busy
			)
				return;
			event.preventDefault();
			runLayoutTransition( () => setOpen( true, { siteId } ) );
			requestAnimationFrame( () => {
				if ( ! newTabButton.current ) {
					document
						.querySelector< HTMLElement >( '[data-active-tab] [data-site-tool-launcher] button' )
						?.focus();
					return;
				}
				newTabButton.current?.focus();
				if ( newTabButton.current?.getAttribute( 'aria-expanded' ) !== 'true' ) {
					newTabButton.current?.click();
				}
			} );
		};
		document.addEventListener( 'keydown', onKeyDown );
		return () => document.removeEventListener( 'keydown', onKeyDown );
	}, [ busy, setOpen, siteId, runLayoutTransition ] );
	const openEmailFolder = () => {
		void connector.openSiteEmailFolder( siteId ).catch( () =>
			showToast( {
				title: __( 'WordPress Studio could not open the email folder.' ),
				intent: 'error',
			} )
		);
	};
	const openInBrowser = ( tab: PreviewTab ) => {
		if ( tab.path === null ) return;
		const realm = getPreviewRealm( tab.path );
		trackOpen( tab.path, 'external' );
		const opening = liveUrl
			? connector.openExternalUrl( resolvePreviewUrl( liveUrl, tab.path, true ), siteId )
			: connector.openSiteUrl( siteId, tab.path, {
					autoLogin: realm !== 'frontend' && ! tab.path.startsWith( '/studio-auto-login' ),
			  } );
		void opening.catch( ( error ) => {
			console.error( 'Failed to open preview tab in browser:', error );
		} );
	};
	const closeTabs = ( ids: string[] ) => {
		const isLastTab = workspace.tabs.every( ( tab ) => ids.includes( tab.id ) );
		closeMany( ids );
		if ( isLastTab ) onClosePanel();
		requestAnimationFrame( () => {
			if ( isLastTab ) {
				document.querySelector< HTMLElement >( '[data-workspace-layout="chat"]' )?.focus();
			} else {
				const selected = list.current?.querySelector< HTMLElement >( '[data-active]' );
				selected?.focus();
				// The tab strip disappears when only one tab remains.
				if ( document.activeElement !== selected ) newTabButton.current?.focus();
			}
		} );
	};
	if ( ! running ) return null;
	const newTabTrigger = (
		<IconButton
			ref={ newTabButton }
			onClick={ liveUrl ? tools.openBrowser : undefined }
			icon={ <PlusIcon /> }
			shortcut={ {
				displayShortcut: displayShortcut.primary( 't' ),
				ariaKeyShortcut: ariaKeyShortcut.primary( 't' ),
			} }
			label={ __( 'New tab' ) }
			tooltipSide="bottom"
			disabled={ busy }
		/>
	);
	return (
		<div
			className={ styles.root }
			data-preview-tabs
			data-multiple={ workspace.tabs.length > 1 || undefined }
		>
			<Tabs
				value={ workspace.selectedId }
				onValueChange={ ( value ) => {
					const id = String( value );
					if ( id === workspace.selectedId ) return;
					const tab = workspace.tabs.find( ( tab ) => tab.id === id );
					if ( tab?.path !== null && tab?.path !== undefined ) trackOpen( tab.path );
					select( id );
				} }
				className={ styles.tabs }
			>
				<TabsList
					ref={ list }
					variant="browser"
					aria-label={ __( 'Preview tabs' ) }
					className={ styles.list }
					data-tab-dragging={ !! reorder.drag || undefined }
					data-tab-drop-committed={ reorder.drag?.committed || undefined }
					onPointerDown={ reorder.onPointerDown }
					onClickCapture={ reorder.onClickCapture }
					onDragStart={ ( event ) => event.preventDefault() }
				>
					{ workspace.tabs.map( ( tab ) => {
						const realm = tab.path === null ? 'frontend' : getPreviewRealm( tab.path );
						const livePage = live && tab.path !== null;
						const { Icon } = getSiteTool( livePage && realm !== 'admin' ? 'frontend' : realm );
						const title = getTabTitle( tab, siteName, live );
						const destination = realm === 'email' ? fileManager : browser;
						const selected = tab.id === workspace.selectedId;
						const terminalId = getTerminalId( tab.path );
						const tabTrigger = (
							<TabsTrigger
								value={ tab.id }
								className={ styles.trigger }
								aria-description={
									livePage
										? sprintf(
												/* translators: %s: site environment. */ __(
													'%s. Use Alt+Shift+Left or Right Arrow to move this tab.'
												),
												remoteLabel
										  )
										: __( 'Use Alt+Shift+Left or Right Arrow to move this tab.' )
								}
								onKeyDown={ ( event ) => {
									reorder.onKeyDown( event, tab.id );
									if ( event.key === 'Delete' ) {
										event.preventDefault();
										closeTabs( [ tab.id ] );
									}
								} }
							>
								<Icon className={ styles.icon } />
								<span className={ styles.title }>{ title }</span>
								{ terminalId && <TerminalStatusMark terminalId={ terminalId } /> }
							</TabsTrigger>
						);
						const contextTrigger = (
							<Menu.ContextMenuTrigger
								render={
									<div
										className={ clsx( styles.tab, selected && styles.selected ) }
										data-tab-reorder-id={ tab.id }
										data-drag-source={ reorder.drag?.id === tab.id || undefined }
										style={ {
											transform: `translateX(${ reorder.getOffset( tab.id ) }px)`,
										} }
										data-preview-selected={ selected || undefined }
									/>
								}
							>
								{ livePage ? (
									<Tooltip disabled={ !! reorder.drag }>
										<TooltipTrigger render={ tabTrigger } />
										<TooltipContent side="bottom" className={ styles.liveTooltip }>
											{ sprintf(
												/* translators: 1: tab title, 2: site environment. */ __( '%1$s · %2$s' ),
												title,
												remoteLabel
											) }
										</TooltipContent>
									</Tooltip>
								) : (
									tabTrigger
								) }
								<IconButton
									variant="muted-ghost"
									size="compact"
									className={ styles.close }
									data-tab-close
									icon={ <XIcon width={ 12 } height={ 12 } /> }
									label={ sprintf( __( 'Close %s' ), title ) }
									onClick={ () => closeTabs( [ tab.id ] ) }
									tooltip={ false }
								/>
							</Menu.ContextMenuTrigger>
						);
						return (
							<Menu.ContextMenuRoot key={ tab.id }>
								{ livePage ? (
									contextTrigger
								) : (
									<ThumbnailTooltip
										side="bottom"
										independentHoverDelay={ 700 }
										label={ sprintf( __( 'Preview of %s' ), title ) }
										thumbnail={
											tab.thumbnail && tab.thumbnail.path === tab.path ? tab.thumbnail.image : null
										}
										disabled={ selected || !! reorder.drag || ! tab.thumbnail }
										trigger={ contextTrigger }
									/>
								) }
								<Menu.ContextPopup>
									<Menu.Item disabled={ busy } onClick={ () => add( '/' ) }>
										<PlusIcon />
										{ __( 'New tab' ) }
									</Menu.Item>
									{ workspace.tabs.length > 1 && <Menu.Separator /> }
									<Menu.Item onClick={ () => closeTabs( [ tab.id ] ) }>
										<XIcon />
										{ __( 'Close tab' ) }
									</Menu.Item>
									{ workspace.tabs.length > 1 && (
										<Menu.Item
											onClick={ () =>
												closeTabs(
													workspace.tabs
														.filter( ( other ) => other.id !== tab.id )
														.map( ( other ) => other.id )
												)
											}
										>
											<XIcon />
											{ _n( 'Close other tab', 'Close other tabs', workspace.tabs.length - 1 ) }
										</Menu.Item>
									) }
									{ workspace.tabs.length > 2 && (
										<Menu.Item
											onClick={ () => closeTabs( workspace.tabs.map( ( other ) => other.id ) ) }
										>
											<XIcon />
											{ __( 'Close all tabs' ) }
										</Menu.Item>
									) }
									<Menu.Separator />
									<Menu.Item
										disabled={
											busy || tab.path === null || realm === 'design' || realm === 'terminal'
										}
										onClick={ realm === 'email' ? openEmailFolder : () => openInBrowser( tab ) }
									>
										{ destination.logo }
										{ /* translators: %s: the browser or system file manager name. */ }
										{ sprintf( __( 'Open in %s' ), destination.label ) }
									</Menu.Item>
								</Menu.ContextPopup>
							</Menu.ContextMenuRoot>
						);
					} ) }
				</TabsList>
			</Tabs>
			{ liveUrl ? (
				newTabTrigger
			) : (
				<Menu.Root>
					<Menu.Trigger render={ newTabTrigger } />
					<Menu.Popup>
						<SiteToolMenuItems site={ site } actions={ tools } />
					</Menu.Popup>
				</Menu.Root>
			) }
			<VisuallyHidden role="status">{ reorder.announcement }</VisuallyHidden>
			{ reorder.drag && draggedTab
				? createPortal(
						<div
							className={ clsx( styles.dragPreview, dragSelected && styles.selected ) }
							data-tab-drag-preview
							data-preview-selected={ dragSelected || undefined }
							data-landing={ reorder.drag.landing || undefined }
							aria-hidden="true"
							style={ {
								width: reorder.drag.slots.find( ( slot ) => slot.id === draggedTab.id )!.width,
								height: reorder.drag.slots.find( ( slot ) => slot.id === draggedTab.id )!.height,
								transform: `translate3d(${ reorder.drag.x }px, ${ reorder.drag.y }px, 0)`,
							} }
						>
							<DragIcon className={ styles.icon } />
							<span className={ styles.title }>{ getTabTitle( draggedTab, siteName, live ) }</span>
						</div>,
						document.body
				  )
				: null }
		</div>
	);
}
