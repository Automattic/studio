import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { designSheet, parseDesignMd, themeJsonDesign } from '@studio/design-md';
import { Menu, ShortcutButton } from '@studio/ds';
import {
	DatabaseIcon,
	DesignSystemIcon,
	GlobeIcon,
	PaperPlaneIcon,
	PlayIcon,
	TerminalIcon,
	WordPressIcon,
} from '@studio/ds/icons';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { UserRoundIcon } from 'lucide-react';
import { useEffect, useId, useMemo, useRef } from 'react';
import { showToast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { previewTabsKey } from '@/data/preview-tabs';
import { useSiteDesign } from '@/data/queries/use-site-design';
import { useIsSiteBusy } from '@/data/queries/use-sites';
import { getSiteType, siteIcons } from '@/data/site-environment';
import { terminalPath } from '@/data/terminal-state';
import { useTerminalsAvailable } from '@/data/terminals';
import { useOpenPreviewTab, useSessionPreviewActions } from '@/data/use-session-ui';
import { useStartSiteWithChat } from '@/data/use-start-site-with-chat';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import { getSiteUrl } from '@/features/sites/get-site-url';
import { getPhpMyAdminUnavailableReason } from '@/features/sites/phpmyadmin';
import {
	DATABASE_HOME_PATH,
	EMAIL_PREVIEW_PATH,
	getRealmNavigationPath,
} from '@/features/sites/site-preview/address-bar';
import { useLivePreviewCanSignIn } from '@/features/sites/site-preview/use-live-preview-sign-in';
import { usePreviewOpenTracks } from '@/features/sites/site-preview/use-preview-open-tracks';
import { isDialogOpen, isTextEntry } from '@/lib/keyboard';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

export function getSiteTool(
	id: 'frontend' | 'admin' | 'staff' | 'database' | 'email' | 'design' | 'terminal'
) {
	return (
		{
			frontend: { label: __( 'Browser' ), Icon: GlobeIcon, shortcut: 'B', action: 'openBrowser' },
			admin: { label: __( 'Admin' ), Icon: WordPressIcon, shortcut: 'A', action: 'openAdmin' },
			staff: {
				label: __( 'Staff admin' ),
				Icon: UserRoundIcon,
				shortcut: 'F',
				action: 'openStaffAdmin',
			},
			database: {
				label: __( 'Database' ),
				Icon: DatabaseIcon,
				shortcut: 'D',
				action: 'openDatabase',
			},
			email: { label: __( 'Email log' ), Icon: PaperPlaneIcon, shortcut: 'E', action: 'openEmail' },
			design: {
				label: __( 'Design System' ),
				Icon: DesignSystemIcon,
				shortcut: 'S',
				action: 'openDesignSystem',
			},
			terminal: {
				label: __( 'Terminal' ),
				Icon: TerminalIcon,
				shortcut: 'T',
				action: 'openTerminal',
			},
		} as const
	 )[ id ];
}

export function useSiteToolActions(
	site: SiteDetails,
	{ liveUrl, onNavigate }: { liveUrl?: string; onNavigate?: ( path: string ) => void } = {}
) {
	const navigate = useNavigate();
	const preview = useSessionPreviewActions();
	const startSite = useStartSiteWithChat();
	const openTab = useOpenPreviewTab( previewTabsKey( site.id, liveUrl ) );
	const runLayoutTransition = useUserWorkspaceLayoutTransition( site.id );
	const trackOpen = usePreviewOpenTracks();
	const terminals = useConnector().terminals;
	const open = async ( path: string, user?: string ) => {
		const location = liveUrl ? path : getRealmNavigationPath( path, getSiteUrl( site ), user );
		if ( onNavigate ) onNavigate( location );
		else openTab( location, { reuse: ! liveUrl && ! site.running } );
		if (
			! liveUrl &&
			! site.running &&
			! ( await startSite.mutateAsync( site.id ).catch( () => false ) )
		)
			return;
		trackOpen( path );
		runLayoutTransition( () => {
			const shown = preview?.current().siteId === site.id;
			preview?.setSite( site.id );
			preview?.setOpen( true );
			if ( ! shown ) {
				return navigate( { to: '/sites/$siteId', params: { siteId: site.id } } );
			}
		} );
	};
	return {
		openBrowser: () => void open( '/' ),
		openAdmin: () => void open( '/wp-admin/' ),
		openStaffAdmin: () => void open( '/wp-admin/', site.staffAdmin ),
		openDatabase: () => {
			if ( site.phpMyAdminSupported !== false ) void open( DATABASE_HOME_PATH );
		},
		openEmail: () => void open( EMAIL_PREVIEW_PATH ),
		openDesignSystem: () => void open( DESIGN_SYSTEM_PREVIEW_PATH ),
		// Each call starts a shell of its own, in the site's folder.
		openTerminal: () =>
			void terminals
				?.open( site.id )
				.then( ( terminal ) => open( terminalPath( terminal.id ) ) )
				.catch( () =>
					showToast( {
						title: __( 'WordPress Studio could not open a terminal.' ),
						intent: 'error',
					} )
				),
		openPath: ( path: string ) => void open( path ),
	};
}

type SiteToolActions = Omit< ReturnType< typeof useSiteToolActions >, 'openPath' >;

function useAvailableSiteTools( site: SiteDetails, live: boolean ) {
	const { data: design } = useSiteDesign( site );
	const designAvailable = useMemo( () => {
		if ( ! design ) return false;
		try {
			designSheet(
				design.design ? parseDesignMd( design.design ) : themeJsonDesign( design.themeJson )
			);
			return true;
		} catch {
			return false;
		}
	}, [ design ] );
	// A live site's preview shows its pages and, where it signs in, its dashboard.
	const liveAdmin = useLivePreviewCanSignIn( site.id );
	const terminalsAvailable = useTerminalsAvailable();
	return ( [ 'frontend', 'admin', 'staff', 'design', 'database', 'email', 'terminal' ] as const )
		.filter(
			( id ) =>
				( ! live || id === 'frontend' || ( id === 'admin' && liveAdmin ) ) &&
				( id !== 'design' || designAvailable ) &&
				( id !== 'staff' || !! site.staffAdmin ) &&
				( id !== 'terminal' || terminalsAvailable )
		)
		.map( ( id ) => ( {
			id,
			...getSiteTool( id ),
			...( live &&
				id === 'frontend' && { Icon: siteIcons[ getSiteType( site.liveRemote?.site ) ] } ),
			disabled: id === 'database' && site.phpMyAdminSupported === false,
		} ) );
}

export function SiteToolLauncher( {
	site,
	actions,
	live = false,
	active = true,
}: {
	site: SiteDetails;
	actions: SiteToolActions;
	live?: boolean;
	active?: boolean;
} ) {
	const tools = useAvailableSiteTools( site, live );
	const busy = useIsSiteBusy( site );
	const databaseReason = live ? undefined : getPhpMyAdminUnavailableReason( site );
	const databaseReasonId = useId();
	useEffect( () => {
		if ( ! active || busy ) return;
		const onKeyDown = ( event: KeyboardEvent ) => {
			if (
				event.defaultPrevented ||
				event.repeat ||
				event.isComposing ||
				event.metaKey ||
				event.ctrlKey ||
				event.altKey ||
				isTextEntry( event.composedPath()[ 0 ] ?? event.target ) ||
				isDialogOpen() ||
				document.querySelector(
					'[role="menu"][data-open], [role="listbox"][data-open], [role="dialog"]:not([data-closed]), [role="alertdialog"]:not([data-closed]), [data-slot="popover-content"][data-open]'
				)
			)
				return;
			const tool = tools.find(
				( tool ) => ! tool.disabled && tool.shortcut.toLowerCase() === event.key.toLowerCase()
			);
			if ( ! tool ) return;
			event.preventDefault();
			event.stopPropagation();
			actions[ tool.action ]();
		};
		document.addEventListener( 'keydown', onKeyDown, true );
		return () => document.removeEventListener( 'keydown', onKeyDown, true );
	}, [ active, busy, tools, actions ] );
	return (
		<div
			data-site-tool-launcher
			className={ styles.launcher }
			role="group"
			aria-label={ __( 'Project tools' ) }
		>
			{ tools.map( ( { id, label, Icon, shortcut, action, disabled } ) => {
				const startsSite = id === 'frontend' && ! live && ! site.running;
				const ToolIcon = startsSite ? PlayIcon : Icon;
				return (
					<ShortcutButton
						key={ id }
						shortcut={ shortcut }
						disabled={ busy || disabled }
						aria-describedby={ id === 'database' && databaseReason ? databaseReasonId : undefined }
						onClick={ actions[ action ] }
					>
						<ToolIcon data-icon="inline-start" />
						{ startsSite ? __( 'Start site' ) : label }
					</ShortcutButton>
				);
			} ) }
			{ databaseReason && (
				<p id={ databaseReasonId } className={ styles.databaseReason }>
					{ databaseReason }
				</p>
			) }
		</div>
	);
}

export function SiteToolMenuItems( {
	site,
	actions,
	live = false,
	includeAdmin = true,
}: {
	site: SiteDetails;
	actions: SiteToolActions;
	live?: boolean;
	includeAdmin?: boolean;
} ) {
	const tools = useAvailableSiteTools( site, live ).filter(
		( tool ) => includeAdmin || tool.id !== 'admin'
	);
	const group = useRef< HTMLDivElement >( null );
	const databaseReason = live ? undefined : getPhpMyAdminUnavailableReason( site );
	const databaseReasonId = useId();
	useEffect( () => {
		const onKeyDown = ( event: KeyboardEvent ) => {
			const scope = group.current;
			const menu = scope?.closest( '[role="menu"]' );
			const target = event.target instanceof Element ? event.target : null;
			if (
				! scope ||
				! menu?.hasAttribute( 'data-open' ) ||
				! target ||
				( ! target.closest( '[role="menu"]' ) &&
					target.getAttribute( 'aria-controls' ) !== menu.id ) ||
				event.defaultPrevented ||
				event.repeat ||
				event.isComposing ||
				event.metaKey ||
				event.ctrlKey ||
				event.altKey ||
				isTextEntry( target )
			)
				return;
			const item = Array.from(
				scope.querySelectorAll< HTMLElement >( '[data-site-tool-key]' )
			).find(
				( item ) =>
					item.dataset.siteToolKey === event.key.toLowerCase() &&
					! item.matches( ':disabled, [aria-disabled="true"], [data-disabled]' )
			);
			if ( ! item ) return;
			event.preventDefault();
			event.stopPropagation();
			item.click();
		};
		document.addEventListener( 'keydown', onKeyDown, true );
		return () => document.removeEventListener( 'keydown', onKeyDown, true );
	}, [] );
	return (
		<Menu.Group ref={ group }>
			{ tools.map( ( { id, label, Icon, shortcut, action, disabled } ) => {
				return (
					<Menu.Item
						key={ id }
						disabled={ disabled }
						aria-describedby={ id === 'database' && databaseReason ? databaseReasonId : undefined }
						onClick={ actions[ action ] }
						data-site-tool-key={ shortcut.toLowerCase() }
						aria-keyshortcuts={ shortcut }
					>
						<Icon />
						{ label }
						<Menu.Shortcut>{ shortcut }</Menu.Shortcut>
					</Menu.Item>
				);
			} ) }
			{ databaseReason && (
				<p id={ databaseReasonId } className={ styles.databaseReason }>
					{ databaseReason }
				</p>
			) }
		</Menu.Group>
	);
}
