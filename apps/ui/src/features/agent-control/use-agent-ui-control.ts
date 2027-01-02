import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { aiSessionBelongsToSite } from '@studio/agent/protocol/sessions/owner-site';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useAgentRunStore } from '@/data/agent-runs/context';
import { useConnector } from '@/data/core';
import {
	closeTabs,
	initialWorkspace,
	openPath,
	patchTab,
	previewTabsKey,
	selectTab,
	type PreviewTabChange,
	type PreviewTabWorkspace,
} from '@/data/preview-tabs';
import { fetchLiveSite, isLiveSiteId } from '@/data/queries/use-live-sites';
import { SESSIONS_QUERY_KEY, useUpdateSessionMetadata } from '@/data/queries/use-sessions';
import { fetchSites, SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { SITE_AGENTS_QUERY_KEY } from '@/data/queries/use-site-agents';
import { chatPinKey, sitePinKey, useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import { USAGE_NOTICE_QUERY_KEY } from '@/data/queries/use-usage-notice';
import { USER_PREFERENCES_QUERY_KEY } from '@/data/queries/user-preferences-query';
import { ACCOUNT_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import { getSections, isSettingsSection, isSiteSection } from '@/data/settings-sections';
import { useOpenSettings } from '@/data/use-open-settings';
import { getSidebar } from '@/data/sidebar-control';
import { getTerminalId, terminalPath } from '@/data/terminal-state';
import { runPreviewBrowserCommand } from '@/data/preview-browser';
import { useSessionUIStore } from '@/data/use-session-ui';
import { useCollapseAll } from '@/features/sidebar';
import {
	DATABASE_HOME_PATH,
	EMAIL_PREVIEW_PATH,
	getPagePath,
	getPreviewRealm,
	getRealmNavigationPath,
	getSiteUrl,
	useOpenAddSite,
} from '@/features/sites';
import { UI_PANEL_TARGETS, UI_TERMINAL_TAB_KIND } from '@studio/agent/protocol/ui-control';
import type {
	UiChatState,
	UiControlAction,
	UiControlResult,
	UiState,
	UiTabKind,
	UiTabState,
} from '@studio/agent/protocol/ui-control';
import type { AiSessionSummary, SiteDetails, UserPreferences } from '@/data/core';

const KIND_PATHS: Record< UiTabKind, string > = {
	frontend: '/',
	admin: '/wp-admin/',
	staff: '/wp-admin/',
	database: DATABASE_HOME_PATH,
	email: EMAIL_PREVIEW_PATH,
	design: DESIGN_SYSTEM_PREVIEW_PATH,
};

// How long a window keeps its claim on a request, so a slower window can't run it too.
const CLAIM_MS = 1000;
// A window that doesn't show the chat's site to the user lets one that does go first.
const HIDDEN_WINDOW_DELAY_MS = 150;
const CHAT_LIST_LIMIT = 100;

const wait = ( ms: number ) => new Promise( ( resolve ) => setTimeout( resolve, ms ) );

// Every window gets the request and only one runs it: first a window that shows the chat's site.
async function claim(
	requestId: string,
	inFront: () => Promise< boolean >,
	run: () => Promise< void >
): Promise< void > {
	if ( ! navigator.locks ) {
		return run();
	}
	if ( document.visibilityState !== 'visible' || ! ( await inFront() ) ) {
		await wait( HIDDEN_WINDOW_DELAY_MS );
	}
	await navigator.locks.request(
		`studio-agent-ui-request:${ requestId }`,
		{ ifAvailable: true },
		async ( lock ) => {
			if ( lock ) {
				await Promise.all( [ run(), wait( CLAIM_MS ) ] );
			}
		}
	);
}

function describeTabs( workspace: PreviewTabWorkspace ): UiTabState[] {
	return workspace.tabs.map( ( tab ) => {
		const terminalId = getTerminalId( tab.path );
		return {
			id: tab.id,
			kind: tab.path === null ? 'blank' : getPreviewRealm( tab.path ),
			path: terminalId ? null : tab.path && getPagePath( tab.path ),
			title: tab.name ?? tab.title,
			selected: tab.id === workspace.selectedId,
			...( terminalId && { terminalId } ),
		};
	} );
}

const tabsKey = ( site: SiteDetails ) =>
	previewTabsKey( site.id, isLiveSiteId( site.id ) ? site.url?.replace( /\/+$/, '' ) : undefined );

/**
 * Runs what the agent asks of the app (the `ui.request` agent event) and answers with what it did.
 * It changes the app's UI store with the actions the app's own controls dispatch, and only the
 * part of the app that is beside the asking chat.
 */
export function useAgentUiControl(): void {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const router = useRouter();
	const navigate = useNavigate();
	const ui = useSessionUIStore();
	const { stateStore } = useAgentRunStore();
	const openSettings = useOpenSettings();
	const openAddSite = useOpenAddSite();
	const { mutateAsync: updateSession } = useUpdateSessionMetadata();
	const { saveForForm: saveSidebar } = useSidebarPreferences();
	const collapseSites = useCollapseAll();

	// The sites and chats are read when the agent asks, from what the app already loaded: a
	// window that gets no request loads nothing for this.
	const findSite = async ( id: string | null | undefined ) => {
		if ( ! id ) {
			return undefined;
		}
		if ( isLiveSiteId( id ) ) {
			return fetchLiveSite( queryClient, connector, id );
		}
		const local =
			queryClient.getQueryData< SiteDetails[] >( SITES_QUERY_KEY ) ??
			( await fetchSites( connector, queryClient ) );
		return local.find( ( candidate ) => candidate.id === id );
	};
	const preferences = () =>
		queryClient.getQueryData< UserPreferences >( USER_PREFERENCES_QUERY_KEY );
	const multiplayer = () => !! preferences()?.multiplayer;
	const isPinned = ( key: string ) => !! preferences()?.sidebarPins?.includes( key );
	const setPinned = async ( key: string, pinned: boolean ) => {
		if ( isPinned( key ) !== pinned ) {
			await saveSidebar(
				pinned
					? { sidebarPinToAdd: key }
					: { sidebarPins: preferences()?.sidebarPins?.filter( ( pin ) => pin !== key ) }
			);
		}
	};
	const readSessions = async () =>
		queryClient.getQueryData< AiSessionSummary[] >( SESSIONS_QUERY_KEY ) ?? connector.getSessions();
	// The site on screen when the asking chat is one of its chats. A chat the user left for
	// another site changes nothing they see.
	const siteBesideChat = async ( sessionId: string ) => {
		const site = await findSite( ui.getState().preview.siteId );
		if ( ! site ) {
			return undefined;
		}
		const isChat = ( session: AiSessionSummary ) => session.id === sessionId;
		const chat =
			( await readSessions() ).find( isChat ) ?? ( await connector.getSessions() ).find( isChat );
		return chat && aiSessionBelongsToSite( chat, site ) ? site : undefined;
	};

	const run = async ( action: UiControlAction, sessionId: string ): Promise< unknown > => {
		const shown = () => ui.getState().preview;
		const siteOf = async ( siteId: string | undefined ): Promise< SiteDetails > => {
			const site = await findSite( siteId ?? shown().siteId );
			if ( ! site ) {
				throw new Error(
					siteId ? 'This site is not in the app.' : 'No site is on screen. Name the site.'
				);
			}
			return site;
		};
		const siteOnScreen = async (): Promise< SiteDetails > => {
			const site = await siteBesideChat( sessionId );
			if ( ! site ) {
				throw new Error(
					'This chat’s site is not on screen now. The app changes only what the user sees beside this chat.'
				);
			}
			return site;
		};
		const sessionOnScreen = () =>
			( router.state.matches.at( -1 )?.params as { sessionId?: string } | undefined )?.sessionId;
		const isBusy = ( id: string ) => {
			const state = stateStore.getState()[ id ];
			return (
				!! state &&
				( state.phase !== 'idle' || !! state.queueSubmissionId || state.queuedPrompts.length > 0 )
			);
		};
		// Where a tab goes for `path`, which is a page of the site or one of Studio's own views.
		const locationOf = ( site: SiteDetails, path: string, kind?: UiTabKind ) => {
			const live = isLiveSiteId( site.id );
			if ( ! path.startsWith( '/' ) && path !== KIND_PATHS[ kind ?? 'frontend' ] ) {
				throw new Error( 'Give a path on the site, starting with "/".' );
			}
			const realm = getPreviewRealm( path );
			if ( live && realm !== 'frontend' && realm !== 'admin' ) {
				throw new Error( 'A live site has no database, email log or design system tab.' );
			}
			if ( realm === 'database' && site.phpMyAdminSupported === false ) {
				throw new Error( 'This site has no database tab.' );
			}
			if ( kind === 'staff' && ( live || ! site.staffAdmin ) ) {
				throw new Error( 'This site has no Staff account.' );
			}
			return live
				? path
				: getRealmNavigationPath(
						path,
						getSiteUrl( site ),
						kind === 'staff' ? site.staffAdmin : undefined
				  );
		};
		const tabsOf = ( site: SiteDetails ) =>
			ui.getState().tabs[ tabsKey( site ) ] ?? initialWorkspace( tabsKey( site ) );
		const changeTabs = ( site: SiteDetails, change: PreviewTabChange ) => {
			ui.dispatch( { type: 'tabs/change', key: tabsKey( site ), change } );
			return { tabs: describeTabs( tabsOf( site ) ) };
		};
		const tabOf = ( site: SiteDetails, id: string ) => {
			if ( ! tabsOf( site ).tabs.some( ( tab ) => tab.id === id ) ) {
				throw new Error( `No tab has the id ${ id }. Read ui_state.` );
			}
			return id;
		};
		const isTerminalTab = ( site: SiteDetails, id: string ) =>
			tabsOf( site ).tabs.some( ( tab ) => tab.id === id && !! getTerminalId( tab.path ) );
		// As the Terminal entry of the site's menu: where the host has terminals and the feature is on.
		const terminalsOf = ( site: SiteDetails ) => {
			if (
				! connector.terminals ||
				isLiveSiteId( site.id ) ||
				preferences()?.experimentalFeatures?.terminal !== true
			) {
				throw new Error( 'This site has no terminal tab.' );
			}
			return connector.terminals;
		};
		const setPanel = ( site: SiteDetails, open: boolean ) =>
			ui.dispatch( { type: 'panel/set-open', value: open, siteId: site.id } );
		// Starting a site is the agent's site_start: here it would be a side effect, and the app
		// can hide the chat when a site starts.
		const requireRunning = ( site: SiteDetails ) => {
			if ( ! isLiveSiteId( site.id ) && ! site.running ) {
				throw new Error( 'The site is stopped. Start it with site_start, then try again.' );
			}
		};

		switch ( action.type ) {
			case 'state.get': {
				const site = await siteOnScreen();
				const { open, chatHiddenBySiteId } = shown();
				const search = router.state.location.search as { settings?: string };
				return {
					siteId: site.id,
					siteName: site.name,
					sessionId: sessionOnScreen() ?? null,
					panel: ! open ? 'closed' : chatHiddenBySiteId[ site.id ] ? 'fullscreen' : 'open',
					sidebar: getSidebar()?.open ? 'open' : 'closed',
					tabs: open ? describeTabs( tabsOf( site ) ) : [],
					settings: search.settings ?? null,
				} satisfies UiState;
			}
			case 'tabs.open': {
				const site = await siteOnScreen();
				if ( action.kind === UI_TERMINAL_TAB_KIND ) {
					const terminals = terminalsOf( site );
					requireRunning( site );
					const terminal = await terminals.open( site.id );
					setPanel( site, true );
					return changeTabs(
						site,
						openPath( terminalPath( terminal.id ), { background: action.background } )
					);
				}
				const path = action.path ?? KIND_PATHS[ action.kind ?? 'frontend' ];
				const location = locationOf( site, path, action.kind );
				requireRunning( site );
				setPanel( site, true );
				return changeTabs( site, openPath( location, { background: action.background } ) );
			}
			case 'tabs.close': {
				const site = await siteOnScreen();
				const before = tabsOf( site ).tabs.map( ( tab ) => tab.id );
				const ids = action.all
					? before
					: ( action.tabIds ?? [ tabsOf( site ).selectedId ] ).map( ( id ) => tabOf( site, id ) );
				const closed = changeTabs( site, closeTabs( ids ) );
				// As in the tab strip: closing the last tab closes the panel.
				if ( before.every( ( id ) => ids.includes( id ) ) ) {
					setPanel( site, false );
					return { tabs: [], panel: 'closed' };
				}
				return closed;
			}
			case 'tabs.focus': {
				const site = await siteOnScreen();
				const id = tabOf( site, action.tabId );
				setPanel( site, true );
				return changeTabs( site, selectTab( id ) );
			}
			case 'tabs.navigate': {
				const site = await siteOnScreen();
				const id = tabOf( site, action.tabId ?? tabsOf( site ).selectedId );
				if ( isTerminalTab( site, id ) ) {
					throw new Error( 'A terminal tab shows no page. Open another tab for the page.' );
				}
				const location = locationOf( site, action.path );
				requireRunning( site );
				setPanel( site, true );
				return changeTabs( site, patchTab( id, { path: location, title: null } ) );
			}
			case 'tabs.rename': {
				const site = await siteOnScreen();
				if ( ! shown().open ) {
					throw new Error( 'No tab is on screen. Open one first.' );
				}
				const id = tabOf( site, action.tabId ?? tabsOf( site ).selectedId );
				return changeTabs( site, patchTab( id, { name: action.name.trim() || undefined } ) );
			}
			case 'tabs.browser': {
				await siteOnScreen();
				if ( ! shown().open ) {
					throw new Error( 'No tab is on screen. Open one first.' );
				}
				if ( ! runPreviewBrowserCommand( action.command ) ) {
					throw new Error(
						action.command === 'reload'
							? 'The tab on screen can’t reload.'
							: `The tab on screen has no page to go ${ action.command } to.`
					);
				}
				return undefined;
			}
			case 'layout.set': {
				if ( ! UI_PANEL_TARGETS.includes( action.panel ) ) {
					throw new Error( 'The panel can be open or closed.' );
				}
				const site = await siteOnScreen();
				if ( action.panel === 'open' ) {
					requireRunning( site );
					ui.dispatch( { type: 'panel/set-fullscreen', value: false, siteId: site.id } );
				}
				setPanel( site, action.panel === 'open' );
				return { panel: action.panel };
			}
			case 'sidebar.set-open': {
				await siteOnScreen();
				const sidebar = getSidebar();
				if ( sidebar?.open !== action.open ) {
					if ( ! sidebar?.toggle ) {
						throw new Error( 'A dialog covers the sidebar. Close it with ui_dialogs first.' );
					}
					sidebar.toggle();
				}
				return { sidebar: action.open ? 'open' : 'closed' };
			}
			case 'sidebar.collapse-sites':
				await siteOnScreen();
				if ( ! collapseSites ) {
					throw new Error(
						'Nothing to collapse: the sidebar is hidden, or no more than one site shows its chats.'
					);
				}
				collapseSites();
				return undefined;
			case 'site.pin': {
				const site = await siteOf( action.siteId );
				await setPinned( sitePinKey( site.id ), action.pinned );
				return { siteId: site.id, siteName: site.name, pinned: action.pinned };
			}
			case 'dialogs.open': {
				await siteOnScreen();
				if ( action.dialog === 'add-site' ) {
					openAddSite();
					return undefined;
				}
				const section = action.section ?? 'general';
				const { localMachine, globalSkills, checkpoints } = connector.capabilities;
				const sections = ( [ 'studio', 'site' ] as const ).flatMap( ( scope ) =>
					getSections( scope, {
						localMachine,
						globalSkills,
						checkpoints,
						bots: multiplayer(),
					} ).map( ( { id } ) => id )
				);
				if ( ! isSettingsSection( section ) || ! sections.includes( section ) ) {
					throw new Error(
						`"${ section }" is not a settings section. The sections: ${ sections.join( ', ' ) }.`
					);
				}
				openSettings(
					section,
					isSiteSection( section ) ? ( await siteOf( action.siteId ) ).id : undefined,
					action.focus
				);
				return undefined;
			}
			case 'dialogs.close':
				await siteOnScreen();
				await navigate( {
					to: '.',
					search: ( previous: Record< string, unknown > ) => ( {
						...previous,
						settings: undefined,
						settingsSite: undefined,
						settingsFocus: undefined,
						addSite: undefined,
						feedback: undefined,
					} ),
				} );
				return undefined;
			case 'chats.list': {
				const site = action.siteId ? await siteOf( action.siteId ) : undefined;
				const chats = ( await readSessions() )
					.filter(
						( session ) =>
							( !! session.firstPrompt || !! session.title ) &&
							!! session.archived === !! action.archived &&
							// The app shows channels only with Multiplayer mode on.
							( ! session.channelId || multiplayer() ) &&
							( ! site || aiSessionBelongsToSite( session, site ) )
					)
					.sort( ( a, b ) => Date.parse( b.updatedAt ) - Date.parse( a.updatedAt ) );
				return {
					chats: chats.slice( 0, CHAT_LIST_LIMIT ).map(
						( session ): UiChatState => ( {
							id: session.id,
							title: session.title ?? session.firstPrompt ?? '',
							siteId: session.ownerSiteId ?? null,
							archived: !! session.archived,
							pinned: isPinned( chatPinKey( session.id ) ),
							unread: !! session.unread,
							running: isBusy( session.id ),
							updatedAt: session.updatedAt ?? null,
						} )
					),
					...( chats.length > CHAT_LIST_LIMIT && { more: chats.length - CHAT_LIST_LIMIT } ),
				};
			}
			case 'chats.update': {
				const session = ( await readSessions() ).find(
					( candidate ) => candidate.id === action.sessionId
				);
				if ( ! session ) {
					throw new Error( 'No chat has this id. List the chats with ui_chats.' );
				}
				const { archived, title, unread, pinned } = action.patch;
				if ( session.isChannelMain && unread === undefined ) {
					throw new Error( 'A site’s main chat can’t be archived, renamed or pinned.' );
				}
				if ( pinned !== undefined ) {
					if ( pinned && session.archived ) {
						throw new Error( 'This chat is archived. Unarchive it first.' );
					}
					await setPinned( chatPinKey( session.id ), pinned );
					return { id: session.id, title: session.title ?? '', pinned };
				}
				if ( archived ) {
					if ( session.id === sessionOnScreen() ) {
						throw new Error(
							'This chat is on screen. Archiving it would take the user out of it, so only the user archives it.'
						);
					}
					if ( isBusy( session.id ) ) {
						throw new Error( 'This chat is running. It can be archived when it stops.' );
					}
				}
				const updated = await updateSession( {
					sessionId: session.id,
					patch: {
						...( archived !== undefined && { archived } ),
						...( title !== undefined && { title: title.trim() } ),
						...( unread !== undefined && { unread } ),
					},
				} );
				return {
					id: updated.id,
					title: updated.title ?? '',
					archived: !! updated.archived,
					unread: !! updated.unread,
				};
			}
			case 'site.open-in': {
				const site = await siteOf( action.siteId );
				if ( action.destination === 'browser' ) {
					await ( isLiveSiteId( site.id ) && site.url
						? connector.openExternalUrl( site.url, site.id )
						: connector.openSiteUrl( site.id, '/' ) );
					return undefined;
				}
				if ( ! connector.capabilities.localMachine || isLiveSiteId( site.id ) ) {
					throw new Error( 'This site’s files are not on this computer.' );
				}
				await {
					terminal: () => connector.openSiteInTerminal( site.id ),
					editor: () => connector.openSiteInEditor( site.id ),
					folder: () => connector.openSiteFolder( site.id ),
				}[ action.destination ]();
				return undefined;
			}
		}
		// An agent built for another version of the app can ask for an action this one doesn't have.
		throw new Error( 'The app can’t do this.' );
	};

	// The listener stays subscribed while the state the actions read moves on.
	const latest = useRef( { run, siteBesideChat } );
	useLayoutEffect( () => {
		latest.current = { run, siteBesideChat };
	} );

	useEffect( () => {
		return connector.onAgentEvent( ( { runId, sessionId, event } ) => {
			// The agent saved settings in the config file: every window reads them again.
			if ( event.type === 'settings.changed' ) {
				void queryClient.invalidateQueries( { queryKey: USER_PREFERENCES_QUERY_KEY } );
				if ( event.keys.includes( 'analyticsEnabled' ) ) {
					void queryClient.invalidateQueries( { queryKey: USAGE_NOTICE_QUERY_KEY } );
				}
				if ( event.keys.some( ( key ) => key.startsWith( 'experimental.' ) ) ) {
					void queryClient.invalidateQueries( { queryKey: ACCOUNT_SITES_QUERY_KEY } );
					void queryClient.invalidateQueries( { queryKey: SITE_AGENTS_QUERY_KEY } );
				}
				return;
			}
			if ( event.type !== 'ui.request' || ! connector.answerAgentUiRequest ) {
				return;
			}
			const { requestId, action } = event;
			const inFront = async () => !! ( await latest.current.siteBesideChat( sessionId ) );
			void claim( requestId, inFront, async () => {
				let result: UiControlResult;
				try {
					const data = await latest.current.run( action, sessionId );
					result = data === undefined ? { ok: true } : { ok: true, data };
				} catch ( error ) {
					result = { ok: false, error: error instanceof Error ? error.message : String( error ) };
				}
				await connector.answerAgentUiRequest?.( runId, requestId, result ).catch( () => {} );
			} );
		} );
	}, [ connector, queryClient ] );
}
