import { IconButton, VisuallyHidden } from '@studio/ds';
import { RotateCwIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useWindowControlsInset } from '@/data/host/use-window-controls-inset';
import { useOpenSettings } from '@/data/use-open-settings';
import { useSiteHeader } from '@/features/sites/site-header-actions';
import { PreviewAddressBar } from '@/features/sites/site-preview/address-bar';
import { BrowserHistoryButton } from './browser-history-button';
import {
	type BrowserMenuItemsProps,
	type PreviewBrowserActions,
	type PreviewResponsiveActions,
	type PreviewScreenshotActions,
} from './browser-menu';
import styles from './style.module.css';
import { ToolbarActions } from './toolbar-actions';
import type { SiteDetails } from '@/data/core';
import type { useFrontendAdminBar } from '@/data/queries/use-frontend-admin-bar';
import type { BrowserNavigationState } from '@/features/sites/site-preview/browser-state';
import type { useBrowserShortcuts } from '@/features/sites/site-preview/use-browser-shortcuts';
import type { BrowserShortcutCommand } from '@studio/agent/protocol/inspector/page-script';

interface PreviewHeaderProps {
	site: SiteDetails;
	inactive?: boolean;
	siteUrl: string;
	path: string;
	live: boolean;
	canPreview: boolean;
	isStarting: boolean;
	isRestarting?: boolean;
	isStopping: boolean;
	browserState: BrowserNavigationState;
	shortcuts: ReturnType< typeof useBrowserShortcuts >;
	onBrowserCommand: ( command: BrowserShortcutCommand ) => void;
	onJump: ( historyIndex: number ) => void;
	onPathChange?: ( path: string ) => void;
	onOpenExternal?: () => void;
	browserActions?: PreviewBrowserActions;
	adminBarActions?: ReturnType< typeof useFrontendAdminBar >;
	onExternalNavigate: ( url: string ) => void;
	responsive?: PreviewResponsiveActions;
	screenshot?: PreviewScreenshotActions;
	annotation?: BrowserMenuItemsProps[ 'annotation' ];
}

export function PreviewHeader( {
	site,
	siteUrl,
	path,
	live,
	canPreview,
	isStarting,
	isRestarting = false,
	isStopping,
	browserState,
	shortcuts,
	onBrowserCommand,
	onJump,
	onPathChange,
	onOpenExternal,
	browserActions,
	adminBarActions,
	onExternalNavigate,
	responsive,
	screenshot,
	annotation,
	inactive = false,
}: PreviewHeaderProps ) {
	const { layout: headerLayout, attachBrowserHeader } = useSiteHeader();
	const windowControlsInset = useWindowControlsInset( 'toolbar' );
	const openSettings = useOpenSettings();
	const { wpcomDashboardUrl } = site;
	const openSiteSettings = ! live
		? () => openSettings( 'site', site.id )
		: wpcomDashboardUrl
		? () => onExternalNavigate( wpcomDashboardUrl )
		: undefined;
	const disabled = ! canPreview || isStarting || isStopping;

	const addressBar = (
		<PreviewAddressBar
			site={ site }
			siteUrl={ siteUrl }
			path={ path }
			remote={ live }
			onNavigate={ ( nextPath ) => onPathChange?.( nextPath ) }
			pageTitle={ browserState.title }
			pageUrl={ browserState.failed ? null : browserState.url }
			loading={ browserState.loading }
			compact={ headerLayout === 'mobile-overflow' }
			onOpenExternal={ onOpenExternal }
			onOpenSiteSettings={ openSiteSettings }
			onExternalNavigate={ onExternalNavigate }
			disabled={ ! canPreview || isStarting || isStopping }
		/>
	);

	return (
		<div
			ref={ inactive ? undefined : attachBrowserHeader }
			data-preview-browser-controls
			data-site-header-layout={ headerLayout }
			className={ styles.header }
			style={
				windowControlsInset
					? {
							paddingRight: `calc(var(--band-inset) + ${ windowControlsInset }px)`,
					  }
					: undefined
			}
			role="toolbar"
			aria-label={ __( 'Preview browser controls' ) }
		>
			{ isStarting || isStopping ? (
				<VisuallyHidden role="status">
					{ isRestarting
						? __( 'Restarting site…' )
						: isStopping
						? __( 'Stopping site…' )
						: __( 'Starting site…' ) }
				</VisuallyHidden>
			) : null }
			<div className={ styles.headerSide }>
				<div data-site-header-navigation className={ styles.navigation }>
					<BrowserHistoryButton
						direction="back"
						showFullUrl={ live }
						browserState={ browserState }
						shortcut={ shortcuts.back }
						disabled={ disabled }
						onStep={ () => onBrowserCommand( 'back' ) }
						onJump={ onJump }
					/>
					<span hidden={ headerLayout === 'mobile-overflow' && ! browserState.canGoForward }>
						<BrowserHistoryButton
							direction="forward"
							showFullUrl={ live }
							browserState={ browserState }
							shortcut={ shortcuts.forward }
							disabled={ disabled }
							onStep={ () => onBrowserCommand( 'forward' ) }
							onJump={ onJump }
						/>
					</span>
					<IconButton
						icon={ <RotateCwIcon /> }
						label={ __( 'Reload' ) }
						shortcut={ shortcuts.reload }
						tooltipSide="bottom"
						disabled={ disabled }
						onClick={ () => onBrowserCommand( 'reload' ) }
					/>
				</div>
			</div>
			<div className={ styles.browserLocation } data-site-header-address>
				{ addressBar }
			</div>
			<ToolbarActions
				canPreview={ canPreview }
				compact={ headerLayout === 'mobile-overflow' }
				actions={ browserActions }
				adminBar={ adminBarActions }
				responsive={ responsive }
				screenshot={ screenshot }
				annotation={ annotation }
				disabled={ disabled }
			/>
		</div>
	);
}
