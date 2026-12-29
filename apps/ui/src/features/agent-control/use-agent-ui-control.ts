import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { aiSessionBelongsToSite } from '@studio/agent/protocol/sessions/owner-site';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useAgentRunStore } from '@/data/agent-runs/context';
import { useConnector } from '@/data/core';
import {
	closeTabs,
	openPath,
	patchTab,
	previewTabsKey,
	selectTab,
	usePreviewTabsControl,
	type PreviewTabWorkspace,
} from '@/data/preview-tabs';
import { fetchLiveSite, isLiveSiteId } from '@/data/queries/use-live-sites';
import { SESSIONS_QUERY_KEY, useUpdateSessionMetadata } from '@/data/queries/use-sessions';
import { fetchSites, SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { SITE_AGENTS_QUERY_KEY } from '@/data/queries/use-site-agents';
import { USAGE_NOTICE_QUERY_KEY } from '@/data/queries/use-usage-notice';
import { USER_PREFERENCES_QUERY_KEY } from '@/data/queries/user-preferences-query';
import { ACCOUNT_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import { isSettingsSection, isSiteSection, SETTINGS_SECTION_IDS } from '@/data/settings-sections';
import { useOpenSettings } from '@/data/use-open-settings';
import { useOpenNewChat, useOpenSite, useOpenSiteChat } from '@/data/use-open-site';
import { runPreviewBrowserCommand } from '@/data/preview-browser';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import { useStartSiteWithChat } from '@/data/use-start-site-with-chat';
import {
	DATABASE_HOME_PATH,
	EMAIL_PREVIEW_PATH,
	getPreviewRealm,
	getRealmNavigationPath,
	getSiteUrl,
	useOpenAddSite,
} from '@/features/sites';
import type {
	UiChatState,
	UiControlAction,
	UiControlResult,
	UiState,
	UiTabKind,
	UiTabState,
} from '@studio/agent/protocol/ui-control';
import type { AiSessionSummary, SiteDetails } from '@/data/core';

const KIND_PATHS: Record< UiTabKind, string > = {
	frontend: '/',
	admin: '/wp-admin/',
	database: DATABASE_HOME_PATH,
	email: EMAIL_PREVIEW_PATH,
	design: DESIGN_SYSTEM_PREVIEW_PATH,
};

// How long a window keeps its claim on a request, so a slower window can't run it too.
const CLAIM_MS = 1000;
// A window the user can't see lets one they can go first.
const HIDDEN_WINDOW_DELAY_MS = 150;
const CHAT_LIST_LIMIT = 100;

const wait = ( ms: number ) => new Promise( ( resolve ) => setTimeout( resolve, ms ) );

// Several windows can show the same chat and each gets the request: only one runs it.
async function claim( requestId: string, run: () => Promise< void > ): Promise< void > {
	if ( ! navigator.locks ) {
		return run();
	}
	if ( document.visibilityState !== 'visible' ) {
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
	return workspace.tabs.map( ( tab ) => ( {
		id: tab.id,
		kind: tab.path === null ? 'blank' : getPreviewRealm( tab.path ),
		path: tab.path,
		title: tab.title,
		selected: tab.id === workspace.selectedId,
	} ) );
}

const tabsKey = ( site: SiteDetails ) =>
	previewTabsKey( site.id, isLiveSiteId( site.id ) ? site.url?.replace( /\/+$/, '' ) : undefined );

/**
 * Runs what the agent asks of the app (the `ui.request` agent event) with the code the app's own
 * controls run, and answers with what it did. Mounted once for the window, so it also works after
 * the agent took the user away from its chat.
 */
export function useAgentUiControl(): void {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const router = useRouter();
	const navigate = useNavigate();
	const preview = useSessionPreviewActions();
	const tabs = usePreviewTabsControl();
	const { stateStore } = useAgentRunStore();
	const openSettings = useOpenSettings();
	const openAddSite = useOpenAddSite();
	const openSite = useOpenSite();
	const openSiteChat = useOpenSiteChat();
	const openNewChat = useOpenNewChat();
	const { mutateAsync: startSite } = useStartSiteWithChat();
	const { mutateAsync: updateSession } = useUpdateSessionMetadata();

	const run = async ( action: UiControlAction ): Promise< unknown > => {
		if ( ! preview ) {
			throw new Error( 'The app is not ready.' );
		}
		const shown = () => preview.current();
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
		const readSessions = async () =>
			queryClient.getQueryData< AiSessionSummary[] >( SESSIONS_QUERY_KEY ) ??
			connector.getSessions();
		const siteOf = async ( siteId: string | undefined ): Promise< SiteDetails > => {
			const site = await findSite( siteId ?? shown().siteId );
			if ( ! site ) {
				throw new Error(
					siteId ? 'This site is not in the app.' : 'No site is on screen. Name the site.'
				);
			}
			return site;
		};
		const isBusy = ( sessionId: string ) => {
			const state = stateStore.getState()[ sessionId ];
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
			return live ? path : getRealmNavigationPath( path, getSiteUrl( site ) );
		};
		const reveal = ( site: SiteDetails ) => {
			const onScreen = shown().siteId === site.id;
			preview.setSite( site.id );
			preview.setOpen( true, { siteId: site.id } );
			if ( ! onScreen ) {
				void navigate( { to: '/sites/$siteId', params: { siteId: site.id } } );
			}
		};

		const goTo = async (
			target: Extract< UiControlAction, { type: 'navigate' } >
		): Promise< undefined > => {
			switch ( target.to ) {
				case 'site':
					openSite( await siteOf( target.siteId ) );
					return undefined;
				case 'chat': {
					const session = ( await readSessions() ).find(
						( candidate ) => candidate.id === target.sessionId
					);
					if ( ! session ) {
						throw new Error( 'No chat has this id. List the chats with ui_chats.' );
					}
					if ( session.ownerSiteId ) {
						await openSiteChat( session.ownerSiteId, session.id );
					} else {
						await navigate( { to: '/sessions/$sessionId', params: { sessionId: session.id } } );
					}
					return undefined;
				}
				case 'new-chat':
					openNewChat( ( await siteOf( target.siteId ) ).id );
					return undefined;
				case 'settings': {
					const section = target.section ?? 'general';
					if ( ! isSettingsSection( section ) ) {
						throw new Error(
							`"${ section }" is not a settings section. The sections: ${ SETTINGS_SECTION_IDS.join(
								', '
							) }.`
						);
					}
					openSettings(
						section,
						isSiteSection( section ) ? ( await siteOf( target.siteId ) ).id : undefined,
						target.focus
					);
					return undefined;
				}
				case 'add-site':
					openAddSite();
					return undefined;
				case 'close-dialogs':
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
			}
		};

		switch ( action.type ) {
			case 'state.get': {
				const { siteId, open, chatHiddenBySiteId } = shown();
				const site = await findSite( siteId );
				const { matches, location } = router.state;
				const params = ( matches.at( -1 )?.params ?? {} ) as { sessionId?: string };
				const search = location.search as { settings?: string };
				return {
					siteId,
					siteName: site?.name ?? null,
					sessionId: params.sessionId ?? null,
					panel: ! open ? 'closed' : siteId && chatHiddenBySiteId[ siteId ] ? 'fullscreen' : 'open',
					tabs: site && open ? describeTabs( tabs.read( tabsKey( site ) ) ) : [],
					settings: search.settings ?? null,
				} satisfies UiState;
			}
			case 'tabs.open': {
				const site = await siteOf( action.siteId );
				const path = action.path ?? KIND_PATHS[ action.kind ?? 'frontend' ];
				const location = locationOf( site, path, action.kind );
				if ( ! isLiveSiteId( site.id ) && ! site.running ) {
					await startSite( site.id );
				}
				const after = tabs.apply(
					tabsKey( site ),
					openPath( location, { background: action.background } )
				);
				reveal( site );
				return { tabs: describeTabs( after ) };
			}
			case 'tabs.close': {
				const site = await siteOf( action.siteId );
				const before = tabs.read( tabsKey( site ) );
				const ids = action.all
					? before.tabs.map( ( tab ) => tab.id )
					: action.tabIds ?? [ before.selectedId ];
				const unknown = ids.filter( ( id ) => ! before.tabs.some( ( tab ) => tab.id === id ) );
				if ( unknown.length ) {
					throw new Error( `No tab has the id ${ unknown.join( ', ' ) }. Read ui_state.` );
				}
				const after = tabs.apply( tabsKey( site ), closeTabs( ids ) );
				// As in the tab strip: closing the last tab closes the panel.
				if ( before.tabs.every( ( tab ) => ids.includes( tab.id ) ) ) {
					preview.setOpen( false, { siteId: site.id } );
					return { tabs: [], panel: 'closed' };
				}
				return { tabs: describeTabs( after ) };
			}
			case 'tabs.focus': {
				const site = await siteOf( action.siteId );
				if ( ! tabs.read( tabsKey( site ) ).tabs.some( ( tab ) => tab.id === action.tabId ) ) {
					throw new Error( `No tab has the id ${ action.tabId }. Read ui_state.` );
				}
				const after = tabs.apply( tabsKey( site ), selectTab( action.tabId ) );
				reveal( site );
				return { tabs: describeTabs( after ) };
			}
			case 'tabs.navigate': {
				const site = await siteOf( action.siteId );
				const before = tabs.read( tabsKey( site ) );
				const tabId = action.tabId ?? before.selectedId;
				if ( ! before.tabs.some( ( tab ) => tab.id === tabId ) ) {
					throw new Error( `No tab has the id ${ tabId }. Read ui_state.` );
				}
				const location = locationOf( site, action.path );
				if ( ! isLiveSiteId( site.id ) && ! site.running ) {
					await startSite( site.id );
				}
				const after = tabs.apply(
					tabsKey( site ),
					patchTab( tabId, { path: location, title: null } )
				);
				reveal( site );
				return { tabs: describeTabs( after ) };
			}
			case 'tabs.browser': {
				if ( ! shown().siteId || ! shown().open ) {
					throw new Error( 'No tab is on screen. Open one first.' );
				}
				if ( ! runPreviewBrowserCommand( action.command ) ) {
					throw new Error(
						action.command === 'reload'
							? 'The tab on screen can\u2019t reload.'
							: `The tab on screen has no page to go ${ action.command } to.`
					);
				}
				return undefined;
			}
			case 'layout.set': {
				const site = await siteOf( undefined );
				if ( action.panel === 'closed' ) {
					preview.setOpen( false, { siteId: site.id } );
				} else {
					if ( ! isLiveSiteId( site.id ) && ! site.running ) {
						throw new Error( 'The site is stopped. Open a tab with ui_tabs, which starts it.' );
					}
					preview.setOpen( true, { siteId: site.id } );
					preview.setChatHidden( action.panel === 'fullscreen', site.id );
				}
				return { panel: action.panel };
			}
			case 'navigate':
				return goTo( action );
			case 'chats.list': {
				const site = action.siteId ? await siteOf( action.siteId ) : undefined;
				const chats = ( await readSessions() )
					.filter(
						( session ) =>
							( !! session.firstPrompt || !! session.title ) &&
							!! session.archived === !! action.archived &&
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
				if ( action.patch.archived ) {
					if ( session.isChannelMain ) {
						throw new Error( 'A site’s main chat can’t be archived.' );
					}
					if ( isBusy( session.id ) ) {
						throw new Error( 'This chat is running. It can be archived when it stops.' );
					}
				}
				const { archived, title, unread } = action.patch;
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
						? connector.openExternalUrl( site.url )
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
	};

	// The listener stays subscribed while the state the actions read moves on.
	const latest = useRef( run );
	useLayoutEffect( () => {
		latest.current = run;
	} );

	useEffect( () => {
		return connector.onAgentEvent( ( { runId, event } ) => {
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
			void claim( requestId, async () => {
				let result: UiControlResult;
				try {
					const data = await latest.current( action );
					result = data === undefined ? { ok: true } : { ok: true, data };
				} catch ( error ) {
					result = { ok: false, error: error instanceof Error ? error.message : String( error ) };
				}
				await connector.answerAgentUiRequest?.( runId, requestId, result ).catch( () => {} );
			} );
		} );
	}, [ connector, queryClient ] );
}
