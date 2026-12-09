import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { QueryClientContext } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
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
import {
	CHAT_WIDTH_RESET_EVENT,
	getDefaultPanelLayout,
	PANEL_WIDTHS_RESET_EVENT,
} from '@/data/resizable-panels';
import { isSiteRestarting } from '@/data/site-restarts';
import { runLayoutTransition } from '@/data/use-workspace-layout-tracks';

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

// What the dashboard layout knows about its route and the site on it. The panel's rules
// (`resolvePanel`) and commands (`useWorkspacePanel`) work from these and the preview's state.
export interface WorkspaceUIState {
	// The site whose workspace is on show.
	routeSiteId?: string;
	// The site in the preview: the route's, or the last one while a route has none.
	previewSiteId?: string;
	// Set on a site's own page, which always shows its preview and no chat.
	homeSiteId?: string;
	supportsPreview: boolean;
	isLive: boolean;
	siteActive: boolean;
	// The preview is still loading behind a panel that was closed.
	loading: boolean;
	narrow: boolean;
}

export function resolvePanel( preview: PreviewUIState, workspace: WorkspaceUIState ) {
	const { previewSiteId = '' } = workspace;
	const visible =
		! workspace.loading &&
		workspace.supportsPreview &&
		!! previewSiteId &&
		( !! workspace.homeSiteId ||
			( preview.siteId === previewSiteId
				? preview.open
				: preview.openBySiteId[ previewSiteId ] ?? workspace.siteActive ) );
	return {
		visible,
		chatHidden:
			visible &&
			( workspace.narrow ||
				!! workspace.homeSiteId ||
				!! preview.chatHiddenBySiteId[ previewSiteId ] ),
	};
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
					Object.entries( next ).every(
						( [ key, value ] ) => workspace[ key as keyof WorkspaceUIState ] === value
					) );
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

function createSessionUIStore() {
	let state = INITIAL_STATE;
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

/** The dashboard layout reports what it knows about its route and the site on it. */
export function useShowWorkspace( workspace: WorkspaceUIState ) {
	const dispatch = useSessionUIDispatch();
	useLayoutEffect( () => dispatch( { type: 'workspace/set', workspace } ) );
	useLayoutEffect(
		() => () => dispatch( { type: 'workspace/set', workspace: null } ),
		[ dispatch ]
	);
}

/**
 * The panel's commands for the workspace on show. They read the state when they run, so they
 * never render their caller, and do nothing when no workspace is on show.
 */
export function useWorkspacePanel() {
	const store = useContext( SessionUIContext );
	const router = useRouter( { warn: false } );
	return useMemo( () => {
		type Options = { instant?: boolean; userInitiated?: boolean };
		const shown = () => {
			const state = store?.getState();
			return state?.workspace
				? { ...state.workspace, ...resolvePanel( state.preview, state.workspace ) }
				: undefined;
		};
		// A site's own page has no chat to show beside the panel.
		const leaveHome = ( homeSiteId?: string ) =>
			homeSiteId
				? router.navigate( { to: '/sites/$siteId/new', params: { siteId: homeSiteId } } )
				: undefined;
		const setOpen = ( open: boolean, options?: Options ) => {
			const workspace = shown();
			if ( ! store || ! workspace ) return;
			runLayoutTransition(
				() => {
					store.dispatch( {
						type: 'panel/set-open',
						value: open,
						siteId: workspace.previewSiteId,
						instant: options?.instant ?? false,
					} );
					return leaveHome( workspace.homeSiteId );
				},
				options?.userInitiated
			);
		};
		const setFullscreen = ( fullscreen: boolean, options?: Options ) => {
			const workspace = shown();
			if ( ! store || ! workspace ) return;
			runLayoutTransition(
				() => {
					store.dispatch( {
						type: 'panel/set-open',
						value: true,
						instant: options?.instant ?? false,
					} );
					store.dispatch( {
						type: 'panel/set-fullscreen',
						value: fullscreen,
						siteId: workspace.previewSiteId,
						instant: options?.instant,
					} );
					return leaveHome( workspace.homeSiteId );
				},
				options?.userInitiated
			);
		};
		// The user's own change, which gives the chat its default width back.
		const changeFullscreen = ( fullscreen: boolean ) => {
			if ( ! fullscreen ) window.dispatchEvent( new Event( CHAT_WIDTH_RESET_EVENT ) );
			setFullscreen( fullscreen, { instant: true, userInitiated: true } );
		};
		const close = () => {
			if ( shown()?.visible ) setOpen( false, { instant: true, userInitiated: true } );
		};
		return {
			setOpen,
			setFullscreen,
			changeFullscreen,
			close,
			toggle: () => {
				if ( shown()?.visible ) close();
				else setFullscreen( false, { instant: true, userInitiated: true } );
			},
			toggleChat: () => {
				const workspace = shown();
				if ( ! workspace ) return;
				if ( workspace.narrow ) {
					setOpen( ! workspace.visible, { instant: true, userInitiated: true } );
				} else changeFullscreen( ! workspace.chatHidden );
			},
			// Closes the panel when it shows that local site.
			closeSite: ( siteId: string ) => {
				const workspace = shown();
				if ( workspace?.routeSiteId === siteId && ! workspace.isLive ) close();
			},
		};
	}, [ store, router ] );
}

/** Whether the chat is hidden in the workspace on show, or null when it isn't that site's. */
export function useSiteChatHidden( siteId?: string ) {
	return useSessionUIState( ( { preview, workspace } ) =>
		siteId && workspace?.routeSiteId === siteId
			? resolvePanel( preview, workspace ).chatHidden
			: null
	);
}
