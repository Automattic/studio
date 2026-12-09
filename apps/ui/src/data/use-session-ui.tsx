import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { QueryClientContext } from '@tanstack/react-query';
import {
	createContext,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useState,
	useSyncExternalStore,
	type ReactNode,
} from 'react';
import { useConnector } from '@/data/core';
import { getDefaultPanelLayout, PANEL_WIDTHS_RESET_EVENT } from '@/data/resizable-panels';
import { isSiteRestarting } from '@/data/site-restarts';

// App-wide UI store (mounted once in the root route, shared by every route
// and dialog under it). Holds the slices of UI state that the chat agent
// can influence (the preview panel) so that components can read/update them
// while a separate bridge — `useSessionCommands` — translates agent events
// into actions.
//
// Add a new behavior by:
//   1. Extending `SessionUIState` with the new slice.
//   2. Adding action variants to `SessionUIAction` and reducer cases.
//   3. Exposing a small consumer hook (like `useSessionPreviewUI`) for the UI.
//   4. Wiring the agent event in `useSessionCommands` via `dispatch`.

interface PreviewUIState {
	open: boolean;
	openBySiteId: Record< string, boolean >;
	instant: boolean;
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

// The workspace the dashboard layout has on show.
interface WorkspaceUIState {
	siteId?: string;
	isLive: boolean;
	chatHidden: boolean;
	canToggleChat: boolean;
}

interface SessionUIState {
	preview: PreviewUIState;
	workspace: WorkspaceUIState | null;
}

type SessionUIAction =
	| { type: 'panel/set-open'; value: boolean; instant?: boolean; siteId?: string }
	| { type: 'panel/toggle' }
	| { type: 'panel/set-fullscreen'; value: boolean; siteId?: string; instant?: boolean }
	| { type: 'panel/reset-layout' }
	| { type: 'preview/navigate'; path: string }
	| { type: 'preview/reload' }
	| { type: 'preview/update-path'; path: string }
	| { type: 'preview/reset-site-path'; siteId: string }
	| { type: 'preview/set-site'; siteId: string; running?: boolean }
	| { type: 'preview/set-revealing'; siteId: string; value: boolean }
	| { type: 'workspace/set'; workspace: WorkspaceUIState | null };

const INITIAL_STATE: SessionUIState = {
	preview: {
		open: getDefaultPanelLayout().open,
		openBySiteId: {},
		instant: false,
		chatHiddenBySiteId: {},
		reloadNonce: 0,
		siteId: null,
		pathsBySiteId: {},
		revealingSiteId: null,
	},
	workspace: null,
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
				( ! siteId || state.preview.openBySiteId[ siteId ] === action.value ) &&
				state.preview.instant === ( action.instant ?? false )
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
					instant: action.instant ?? false,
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
				instant: siteId === state.preview.siteId ? action.instant ?? false : state.preview.instant,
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
					instant: false,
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
					instant: false,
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
					instant: true,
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
		case 'workspace/set': {
			const { workspace } = state;
			const next = action.workspace;
			const same =
				workspace === next ||
				( !! workspace &&
					!! next &&
					workspace.siteId === next.siteId &&
					workspace.isLive === next.isLive &&
					workspace.chatHidden === next.chatHidden &&
					workspace.canToggleChat === next.canToggleChat );
			return same ? state : { ...state, workspace: next };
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

type LayoutUpdate = () => void | Promise< unknown >;

// What the workspace on show can do. Its layout sets them; they change on every render of it,
// so they stay out of the state.
interface WorkspaceCommands {
	close: () => void;
	toggle: () => void;
	toggleChat: () => void;
	runLayoutTransition: ( update: LayoutUpdate, userInitiated?: boolean, siteId?: string ) => void;
}

function createSessionUIStore() {
	let state = INITIAL_STATE;
	let commands: WorkspaceCommands | null = null;
	const listeners = new Set< () => void >();
	return {
		getState: () => state,
		dispatch: ( action: SessionUIAction ) => {
			const next = reducer( state, action );
			if ( next === state ) return;
			state = next;
			listeners.forEach( ( listener ) => listener() );
		},
		subscribe: ( listener: () => void ) => {
			listeners.add( listener );
			return () => void listeners.delete( listener );
		},
		commands: () => commands,
		setCommands: ( next: WorkspaceCommands | null ) => {
			commands = next;
		},
	};
}

const SessionUIContext = createContext< ReturnType< typeof createSessionUIStore > | null >( null );

export function SessionUIProvider( { children }: { children: ReactNode } ) {
	// Views mount their own provider so they stay usable standalone (e.g. in
	// tests), but when one is already mounted above — the root route —
	// the nested provider reuses it instead of forking the state.
	if ( useContext( SessionUIContext ) ) {
		return <>{ children }</>;
	}
	return <SessionUIProviderRoot>{ children }</SessionUIProviderRoot>;
}

function SessionUIProviderRoot( { children }: { children: ReactNode } ) {
	const connector = useConnector();
	const queryClient = useContext( QueryClientContext );
	const [ store ] = useState( createSessionUIStore );
	useEffect( () => {
		const reset = () => store.dispatch( { type: 'panel/reset-layout' } );
		window.addEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
		return () => window.removeEventListener( PANEL_WIDTHS_RESET_EVENT, reset );
	}, [ store ] );

	useEffect(
		() =>
			connector.onSiteEvent( ( event ) => {
				if (
					event.event === SITE_EVENTS.UPDATED &&
					event.running === false &&
					! isSiteRestarting( queryClient, event.siteId )
				) {
					store.dispatch( { type: 'preview/reset-site-path', siteId: event.siteId } );
				}
			} ),
		[ connector, queryClient, store ]
	);

	return <SessionUIContext.Provider value={ store }>{ children }</SessionUIContext.Provider>;
}

const noStore = () => () => {};

// Renders its caller only when the slice it selects changes, so select a value the reducer keeps.
function useSessionUIState< T >( select: ( state: SessionUIState ) => T ): T | null {
	const store = useContext( SessionUIContext );
	return useSyncExternalStore( store?.subscribe ?? noStore, () =>
		store ? select( store.getState() ) : null
	);
}

export function useSessionUIDispatch(): ( action: SessionUIAction ) => void {
	const store = useContext( SessionUIContext );
	if ( ! store ) {
		throw new Error( 'useSessionUIDispatch must be used within a SessionUIProvider' );
	}
	return store.dispatch;
}

interface SessionPreviewUI {
	readonly open: boolean;
	readonly openBySiteId: Record< string, boolean >;
	readonly instant: boolean;
	readonly chatHidden: boolean;
	readonly chatHiddenBySiteId: Record< string, boolean >;
	readonly path: string;
	readonly reloadNonce: number;
	readonly siteId: string | null;
	readonly pathsBySiteId: Record< string, string >;
	readonly revealingSiteId: string | null;
	setOpen: ( value: boolean, options?: { instant?: boolean; siteId?: string } ) => void;
	toggle: () => void;
	setChatHidden: ( value: boolean, siteId?: string, options?: { instant?: boolean } ) => void;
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
	const store = useContext( SessionUIContext );
	return useMemo( () => {
		if ( ! store ) {
			return null;
		}
		const { dispatch } = store;
		const actions: Pick<
			SessionPreviewUI,
			| 'setOpen'
			| 'toggle'
			| 'setChatHidden'
			| 'navigate'
			| 'updatePath'
			| 'setSite'
			| 'setRevealing'
		> = {
			setOpen: ( value, { instant = false, siteId } = {} ) =>
				dispatch( { type: 'panel/set-open', value, instant, siteId } ),
			toggle: () => dispatch( { type: 'panel/toggle' } ),
			setChatHidden: ( value, siteId, options ) =>
				dispatch( { type: 'panel/set-fullscreen', value, siteId, instant: options?.instant } ),
			navigate: ( path ) => dispatch( { type: 'preview/navigate', path } ),
			updatePath: ( path ) => dispatch( { type: 'preview/update-path', path } ),
			setSite: ( siteId, options ) =>
				dispatch( { type: 'preview/set-site', siteId, running: options?.running } ),
			setRevealing: ( siteId, value ) =>
				dispatch( { type: 'preview/set-revealing', siteId, value } ),
		};
		return { current: () => store.getState().preview, ...actions };
	}, [ store ] );
}

// Like `useSessionPreviewUI`, but returns null when no SessionUIProvider is
// mounted (standalone views, tests), so callers can fall
// back to non-preview behavior (e.g. opening the external browser).
export function useOptionalSessionPreviewUI(): SessionPreviewUI | null {
	const preview = useSessionUIState( ( state ) => state.preview );
	const actions = useSessionPreviewActions();
	return useMemo( () => {
		if ( ! preview || ! actions ) {
			return null;
		}
		return {
			open: preview.open,
			openBySiteId: preview.openBySiteId,
			instant: preview.instant,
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

/** The dashboard layout tells the store which workspace is on show and what it can do. */
export function useShowWorkspace( workspace: WorkspaceUIState, commands: WorkspaceCommands ) {
	const store = useContext( SessionUIContext );
	useLayoutEffect( () => {
		if ( ! store ) return;
		store.setCommands( commands );
		store.dispatch( { type: 'workspace/set', workspace } );
	} );
	useLayoutEffect(
		() => () => {
			if ( ! store ) return;
			store.setCommands( null );
			store.dispatch( { type: 'workspace/set', workspace: null } );
		},
		[ store ]
	);
}

/** The workspace on show, when it is that site's. */
export function useSiteWorkspace( siteId?: string ) {
	const store = useContext( SessionUIContext );
	const workspace = useSessionUIState( ( state ) => state.workspace );
	return useMemo( () => {
		if ( ! store || ! workspace || ! siteId || workspace.siteId !== siteId ) return undefined;
		return {
			chatHidden: workspace.chatHidden,
			toggle: () => store.commands()?.toggle(),
			toggleChat: workspace.canToggleChat ? () => store.commands()?.toggleChat() : undefined,
		};
	}, [ store, workspace, siteId ] );
}

/** Commands for event handlers, whatever workspace is on show: they never render their caller. */
export function useWorkspaceCommands() {
	const store = useContext( SessionUIContext );
	return useMemo(
		() => ( {
			// Closes the panel when it shows that local site.
			closeSite: ( siteId: string ) => {
				const workspace = store?.getState().workspace;
				if ( workspace?.siteId === siteId && ! workspace.isLive ) store?.commands()?.close();
			},
			// Runs a layout change the user asked for, tracked when it is for the site on show.
			runLayoutTransition: ( update: LayoutUpdate, siteId?: string ) => {
				const commands = store?.commands();
				if ( commands && siteId ) commands.runLayoutTransition( update, true, siteId );
				else void update();
			},
		} ),
		[ store ]
	);
}
