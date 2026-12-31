import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { QueryClientContext } from '@tanstack/react-query';
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
	useSyncExternalStore,
	type Dispatch,
	type ReactNode,
} from 'react';
import { useConnector } from '@/data/core';
import {
	closeTabs,
	forgetSiteTabs,
	initialWorkspace,
	openPath,
	patchTab,
	previewTabsKey,
	resetStoppedSiteTab,
	selectTab,
	type PreviewTab,
	type PreviewTabChange,
	type PreviewTabWorkspaces,
} from '@/data/preview-tabs';
import { getDefaultPanelLayout, PANEL_WIDTHS_RESET_EVENT } from '@/data/resizable-panels';
import { isSiteRestarting } from '@/data/site-restarts';
import { applyTerminalEvent, getTerminalId, terminalPath } from '@/data/terminal-state';

// The app's UI store: the layout around the chat (the panel and its tabs), in one place for the
// whole app. Components read it and change it through the hooks below. The agent changes it the
// same way, with the same actions: `useSessionCommands` for what a chat's events ask for, and
// `useAgentUiControl` for the agent's UI tools.
//
// Where the app is (the screen, an open dialog) is the router's, and sites, chats and settings
// are the backend's: neither has a copy here.
//
// Add a new behavior by:
//   1. Extending `SessionUIState` with the new slice.
//   2. Adding action variants to `SessionUIAction` and reducer cases.
//   3. Exposing a small consumer hook (like `useSessionPreviewUI`) for the UI.
//   4. Dispatching the action from the agent's bridge, if the agent can ask for it.

interface PreviewUIState {
	open: boolean;
	openBySiteId: Record< string, boolean >;
	// The chat pane is hidden and the preview takes its place; the sidebar stays.
	// Only applied while the preview is open.
	chatHiddenBySiteId: Record< string, boolean >;
	reloadNonce: number;
	// Currently previewed site.
	siteId: string | null;
	// Last visited path per site, so switching back restores it. In-memory only.
	pathsBySiteId: Record< string, string >;
	// A just-started site whose first page is still loading.
	revealingSiteId: string | null;
}

// The path a site's preview shows: its last visited path, or home.
export function pathForSite(
	pathsBySiteId: Record< string, string >,
	siteId: string | null | undefined
): string {
	return siteId ? pathsBySiteId[ siteId ] ?? '/' : '/';
}

interface SessionUIState {
	preview: PreviewUIState;
	// The panel's tabs, by `previewTabsKey`. A site with none here has its first tab only.
	tabs: PreviewTabWorkspaces;
}

export type SessionUIAction =
	| { type: 'panel/set-open'; value: boolean; siteId?: string }
	| { type: 'panel/toggle' }
	| { type: 'panel/set-fullscreen'; value: boolean; siteId?: string }
	| { type: 'panel/reset-layout' }
	| { type: 'preview/navigate'; path: string }
	| { type: 'preview/reload' }
	| { type: 'preview/update-path'; path: string }
	| { type: 'preview/reset-site-path'; siteId: string }
	| { type: 'preview/set-site'; siteId: string; running?: boolean }
	| { type: 'preview/set-revealing'; siteId: string; value: boolean }
	| { type: 'tabs/change'; key: string; change: PreviewTabChange; initialPath?: string }
	| { type: 'tabs/forget-site'; siteId: string };

const INITIAL_STATE: SessionUIState = {
	preview: {
		open: getDefaultPanelLayout().open,
		openBySiteId: {},
		chatHiddenBySiteId: {},
		reloadNonce: 0,
		siteId: null,
		pathsBySiteId: {},
		revealingSiteId: null,
	},
	tabs: {},
};

function reducer( state: SessionUIState, action: SessionUIAction ): SessionUIState {
	switch ( action.type ) {
		case 'panel/set-open': {
			const siteId = action.siteId ?? state.preview.siteId;
			if ( siteId && siteId !== state.preview.siteId ) {
				return {
					...state,
					preview: {
						...state.preview,
						openBySiteId: { ...state.preview.openBySiteId, [ siteId ]: action.value },
						chatHiddenBySiteId: action.value
							? state.preview.chatHiddenBySiteId
							: { ...state.preview.chatHiddenBySiteId, [ siteId ]: false },
					},
				};
			}
			if (
				state.preview.open === action.value &&
				( action.value || ! siteId || ! state.preview.chatHiddenBySiteId[ siteId ] ) &&
				( ! siteId || state.preview.openBySiteId[ siteId ] === action.value )
			)
				return state;
			return {
				...state,
				preview: rememberVisibility( {
					...state.preview,
					open: action.value,
					chatHiddenBySiteId:
						! action.value && siteId
							? { ...state.preview.chatHiddenBySiteId, [ siteId ]: false }
							: state.preview.chatHiddenBySiteId,
				} ),
			};
		}
		case 'panel/toggle':
			return reducer( state, { type: 'panel/set-open', value: ! state.preview.open } );
		case 'panel/set-fullscreen': {
			const siteId = action.siteId ?? state.preview.siteId;
			if ( ! siteId || ( state.preview.chatHiddenBySiteId[ siteId ] ?? false ) === action.value )
				return state;
			const preview = {
				...state.preview,
				chatHiddenBySiteId: { ...state.preview.chatHiddenBySiteId, [ siteId ]: action.value },
			};
			return {
				...state,
				preview: siteId === preview.siteId ? rememberVisibility( preview ) : preview,
			};
		}
		case 'panel/reset-layout':
			return {
				...state,
				preview: {
					...state.preview,
					siteId: null,
					open: getDefaultPanelLayout().open,
					openBySiteId: {},
					chatHiddenBySiteId: {},
				},
			};
		case 'preview/navigate':
			return {
				...state,
				preview: rememberVisibility( {
					...state.preview,
					pathsBySiteId: rememberPath( state.preview, action.path ),
					reloadNonce: state.preview.reloadNonce + 1,
					open: true,
				} ),
			};
		case 'preview/reload':
			// Reload in place, without opening a closed panel.
			return {
				...state,
				preview: { ...state.preview, reloadNonce: state.preview.reloadNonce + 1 },
			};
		case 'preview/update-path': {
			const pathsBySiteId = rememberPath( state.preview, action.path );
			return pathsBySiteId === state.preview.pathsBySiteId
				? state
				: { ...state, preview: { ...state.preview, pathsBySiteId } };
		}
		case 'preview/reset-site-path':
			return {
				...state,
				preview: {
					...state.preview,
					pathsBySiteId: { ...state.preview.pathsBySiteId, [ action.siteId ]: '/' },
				},
				tabs: resetStoppedSiteTab( state.tabs, action.siteId ),
			};

		case 'preview/set-site': {
			if ( state.preview.siteId === action.siteId ) return state;
			return {
				...state,
				preview: {
					...state.preview,
					siteId: action.siteId,
					open:
						state.preview.openBySiteId[ action.siteId ] ??
						getDefaultPanelLayout( action.running ?? false ).open,
				},
			};
		}
		case 'preview/set-revealing': {
			const revealingSiteId = action.value
				? action.siteId
				: state.preview.revealingSiteId === action.siteId
				? null
				: state.preview.revealingSiteId;
			return revealingSiteId === state.preview.revealingSiteId
				? state
				: { ...state, preview: { ...state.preview, revealingSiteId } };
		}
		case 'tabs/change': {
			const before = state.tabs[ action.key ] ?? initialWorkspace( action.key, action.initialPath );
			const after = action.change( before );
			return state.tabs[ action.key ] === after
				? state
				: { ...state, tabs: { ...state.tabs, [ action.key ]: after } };
		}
		case 'tabs/forget-site': {
			const tabs = forgetSiteTabs( state.tabs, action.siteId );
			return tabs === state.tabs ? state : { ...state, tabs };
		}
	}
}

function rememberVisibility( preview: PreviewUIState ): PreviewUIState {
	return {
		...preview,
		openBySiteId: preview.siteId
			? { ...preview.openBySiteId, [ preview.siteId ]: preview.open }
			: preview.openBySiteId,
	};
}

function rememberPath( preview: PreviewUIState, path: string ): Record< string, string > {
	if ( ! preview.siteId || preview.pathsBySiteId[ preview.siteId ] === path ) {
		return preview.pathsBySiteId;
	}
	return { ...preview.pathsBySiteId, [ preview.siteId ]: path };
}

export interface SessionUIStore {
	getState: () => SessionUIState;
	dispatch: Dispatch< SessionUIAction >;
	subscribe: ( listener: () => void ) => () => void;
}

function createStore(): SessionUIStore {
	let state = INITIAL_STATE;
	const listeners = new Set< () => void >();
	return {
		getState: () => state,
		dispatch( action ) {
			const next = reducer( state, action );
			if ( next === state ) return;
			state = next;
			listeners.forEach( ( listener ) => listener() );
		},
		subscribe( listener ) {
			listeners.add( listener );
			return () => {
				listeners.delete( listener );
			};
		},
	};
}

const StoreContext = createContext< SessionUIStore | null >( null );
// Whether this part of the app has the panel: not in a view rendered alone.
const PanelContext = createContext( false );
const subscribeToNothing = () => () => {};

// Holds the store, once for the app: a provider under another reuses its store.
export function SessionUIStoreProvider( { children }: { children: ReactNode } ) {
	if ( useContext( StoreContext ) ) {
		return <>{ children }</>;
	}
	return <SessionUIStoreRoot>{ children }</SessionUIStoreRoot>;
}

// Views mount their own provider so they stay usable standalone (e.g. in
// tests), on the store of the app when there is one.
export function SessionUIProvider( { children }: { children: ReactNode } ) {
	return (
		<SessionUIStoreProvider>
			<PanelContext.Provider value>{ children }</PanelContext.Provider>
		</SessionUIStoreProvider>
	);
}

function SessionUIStoreRoot( { children }: { children: ReactNode } ) {
	const connector = useConnector();
	const queryClient = useContext( QueryClientContext );
	const [ store ] = useState( createStore );
	useEffect( () => {
		const reset = () => store.dispatch( { type: 'panel/reset-layout' } );
		window.addEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
		return () => window.removeEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
	}, [ store ] );

	useEffect(
		() =>
			connector.onSiteEvent( ( event ) => {
				if ( event.event === SITE_EVENTS.DELETED ) {
					store.dispatch( { type: 'tabs/forget-site', siteId: event.siteId } );
					return;
				}
				if (
					event.event === SITE_EVENTS.UPDATED &&
					! event.running &&
					! isSiteRestarting( queryClient, event.siteId )
				) {
					store.dispatch( { type: 'preview/reset-site-path', siteId: event.siteId } );
				}
			} ),
		[ connector, queryClient, store ]
	);

	useEffect(
		() =>
			connector.terminals?.onEvent( ( event ) => {
				if ( queryClient ) applyTerminalEvent( queryClient, event );
				if ( event.type === 'closed' ) {
					const path = terminalPath( event.id );
					for ( const [ key, workspace ] of Object.entries( store.getState().tabs ) ) {
						const ids = workspace.tabs
							.filter( ( tab ) => tab.path === path )
							.map( ( tab ) => tab.id );
						if ( ids.length ) {
							store.dispatch( { type: 'tabs/change', key, change: closeTabs( ids ) } );
						}
					}
				} else if ( event.type === 'opened' && event.terminal.openedBy === 'agent' ) {
					// The agent's terminal gets a tab, so the user watches what it runs.
					store.dispatch( {
						type: 'tabs/change',
						key: previewTabsKey( event.terminal.siteId ),
						change: openPath( terminalPath( event.terminal.id ) ),
					} );
				}
			} ),
		[ connector, queryClient, store ]
	);

	// A terminal lives as long as a tab shows it.
	useEffect( () => {
		const terminals = connector.terminals;
		if ( ! terminals ) return;
		let tabs = store.getState().tabs;
		let shown = new Set< string >();
		return store.subscribe( () => {
			if ( store.getState().tabs === tabs ) return;
			tabs = store.getState().tabs;
			const next = new Set(
				Object.values( tabs )
					.flatMap( ( workspace ) => workspace.tabs )
					.flatMap( ( tab ) => getTerminalId( tab.path ) ?? [] )
			);
			for ( const id of shown ) {
				if ( ! next.has( id ) ) void terminals.close( id );
			}
			shown = next;
		} );
	}, [ connector, store ] );

	return <StoreContext.Provider value={ store }>{ children }</StoreContext.Provider>;
}

// The store itself, for an event handler that reads the state as it is now.
export function useSessionUIStore(): SessionUIStore {
	const store = useContext( StoreContext );
	if ( ! store ) {
		throw new Error( 'useSessionUIStore must be used within a SessionUIProvider' );
	}
	return store;
}

export function useSessionUIDispatch(): Dispatch< SessionUIAction > {
	return useSessionUIStore().dispatch;
}

interface SessionPreviewUI {
	readonly open: boolean;
	readonly openBySiteId: Record< string, boolean >;
	readonly chatHidden: boolean;
	readonly chatHiddenBySiteId: Record< string, boolean >;
	readonly path: string;
	readonly reloadNonce: number;
	readonly siteId: string | null;
	readonly pathsBySiteId: Record< string, string >;
	readonly revealingSiteId: string | null;
	setOpen: ( value: boolean, options?: { siteId?: string } ) => void;
	toggle: () => void;
	setChatHidden: ( value: boolean, siteId?: string ) => void;
	// Opens the panel on `path` and reloads it, like an agent-driven navigation.
	navigate: ( path: string ) => void;
	updatePath: ( path: string ) => void;
	setSite: ( siteId: string, options?: { running: boolean } ) => void;
	setRevealing: ( siteId: string, value: boolean ) => void;
}

/**
 * The preview's actions, and its state as `current()` for event handlers. Unlike
 * `useOptionalSessionPreviewUI`, it doesn't render its caller again when the preview changes.
 */
export function useSessionPreviewActions() {
	const store = useContext( StoreContext );
	const hasPanel = useContext( PanelContext );
	return useMemo( () => {
		if ( ! store || ! hasPanel ) {
			return null;
		}
		const { dispatch } = store;
		return {
			current: () => store.getState().preview,
			reload: () => dispatch( { type: 'preview/reload' } ),
			setOpen: ( value: boolean, { siteId }: { siteId?: string } = {} ) =>
				dispatch( { type: 'panel/set-open', value, siteId } ),
			toggle: () => dispatch( { type: 'panel/toggle' } ),
			setChatHidden: ( value: boolean, siteId?: string ) =>
				dispatch( { type: 'panel/set-fullscreen', value, siteId } ),
			navigate: ( path: string ) => dispatch( { type: 'preview/navigate', path } ),
			updatePath: ( path: string ) => dispatch( { type: 'preview/update-path', path } ),
			setSite: ( siteId: string, options?: { running: boolean } ) =>
				dispatch( { type: 'preview/set-site', siteId, running: options?.running } ),
			setRevealing: ( siteId: string, value: boolean ) =>
				dispatch( { type: 'preview/set-revealing', siteId, value } ),
		};
	}, [ store, hasPanel ] );
}

// Like `useSessionPreviewUI`, but returns null when no SessionUIProvider is
// mounted (standalone views, tests), so callers can fall
// back to non-preview behavior (e.g. opening the external browser).
export function useOptionalSessionPreviewUI(): SessionPreviewUI | null {
	const store = useContext( StoreContext );
	const actions = useSessionPreviewActions();
	const preview = useSyncExternalStore(
		store?.subscribe ?? subscribeToNothing,
		() => store?.getState().preview
	);
	return useMemo( () => {
		if ( ! preview || ! actions ) {
			return null;
		}
		return {
			open: preview.open,
			openBySiteId: preview.openBySiteId,
			chatHidden: preview.open && ( preview.chatHiddenBySiteId[ preview.siteId ?? '' ] ?? false ),
			chatHiddenBySiteId: preview.chatHiddenBySiteId,
			path: pathForSite( preview.pathsBySiteId, preview.siteId ),
			reloadNonce: preview.reloadNonce,
			siteId: preview.siteId,
			pathsBySiteId: preview.pathsBySiteId,
			revealingSiteId: preview.revealingSiteId,
			...actions,
		};
	}, [ preview, actions ] );
}

export function useSessionPreviewUI(): SessionPreviewUI {
	const ui = useOptionalSessionPreviewUI();
	if ( ! ui ) {
		throw new Error( 'useSessionPreviewUI must be used within a SessionUIProvider' );
	}
	return ui;
}

// Unlike usePreviewTabs, callers don't render again when tabs change.
export function useOpenPreviewTab( key: string ) {
	const { dispatch } = useSessionUIStore();
	return ( path: string, { reuse = false } = {} ) =>
		dispatch( { type: 'tabs/change', key, change: openPath( path, { reuse } ) } );
}

export function usePreviewTabs( key: string, initialPath = '/' ) {
	const store = useSessionUIStore();
	const stored = useSyncExternalStore( store.subscribe, () => store.getState().tabs[ key ] );
	const initial = useMemo( () => initialWorkspace( key, initialPath ), [ key, initialPath ] );
	const workspace = stored ?? initial;
	const { dispatch } = store;
	const update = useCallback(
		( change: PreviewTabChange ) => dispatch( { type: 'tabs/change', key, change, initialPath } ),
		[ dispatch, key, initialPath ]
	);
	const patch = useCallback(
		( id: string, patch: Partial< Pick< PreviewTab, 'path' | 'title' > > ) =>
			update( patchTab( id, patch ) ),
		[ update ]
	);
	const add = useCallback(
		( path: string | null = null, { background = false }: { background?: boolean } = {} ) => {
			update( openPath( path, { background } ) );
		},
		[ update ]
	);
	const select = ( id: string ) => update( selectTab( id ) );
	const closeMany = ( ids: readonly string[] ) => update( closeTabs( ids ) );
	return {
		workspace,
		selected: workspace.tabs.find( ( tab ) => tab.id === workspace.selectedId )!,
		patch,
		add,
		select,
		closeMany,
		update,
	};
}
