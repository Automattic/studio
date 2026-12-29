import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { QueryClientContext } from '@tanstack/react-query';
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from 'react';
import { useConnector } from '@/data/core';
import { NARROW_WORKSPACE_QUERY } from '@/data/resizable-panels';
import { isSiteRestarting } from '@/data/site-restarts';
import { applyTerminalEvent, getTerminalId, terminalPath } from '@/data/terminals';

export interface PreviewTab {
	thumbnail?: { path: string; image: string };
	id: string;
	path: string | null;
	title: string | null;
}
export interface PreviewTabWorkspace {
	tabs: PreviewTab[];
	selectedId: string;
	focusRequest: number;
}
type Workspaces = Record< string, PreviewTabWorkspace >;
type Update = (
	key: string,
	initial: PreviewTabWorkspace,
	change: ( workspace: PreviewTabWorkspace ) => PreviewTabWorkspace
) => void;
const Context = createContext< { workspaces: Workspaces; update: Update } | null >( null );
const UpdateContext = createContext< Update | null >( null );
const initialWorkspace = ( key: string, path = '/' ): PreviewTabWorkspace => ( {
	tabs: [ { id: `${ key }:initial`, path, title: null } ],
	selectedId: `${ key }:initial`,
	focusRequest: 0,
} );
export const previewTabsKey = ( siteId: string, liveUrl?: string ) =>
	`${ siteId }:${ liveUrl ?? 'local' }`;
export function PreviewTabsProvider( { children }: { children: ReactNode } ) {
	const connector = useConnector();
	const queryClient = useContext( QueryClientContext );
	const [ workspaces, setWorkspaces ] = useState< Workspaces >( {} );
	useEffect(
		() =>
			connector.onSiteEvent( ( event ) => {
				if ( event.event === SITE_EVENTS.DELETED ) {
					setWorkspaces( ( current ) =>
						Object.fromEntries(
							Object.entries( current ).filter(
								( [ key ] ) => ! key.startsWith( `${ event.siteId }:` )
							)
						)
					);
				} else if (
					event.event === SITE_EVENTS.UPDATED &&
					! event.running &&
					! isSiteRestarting( queryClient, event.siteId )
				) {
					setWorkspaces( ( current ) => {
						const key = previewTabsKey( event.siteId );
						const workspace = current[ key ];
						if ( ! workspace ) return current;
						return {
							...current,
							[ key ]: {
								...workspace,
								tabs: workspace.tabs.map( ( tab ) =>
									tab.id === workspace.selectedId ? { ...tab, path: '/', title: null } : tab
								),
							},
						};
					} );
				}
			} ),
		[ connector, queryClient ]
	);
	useEffect(
		() =>
			connector.terminals?.onEvent( ( event ) => {
				if ( queryClient ) applyTerminalEvent( queryClient, event );
				if ( event.type === 'closed' ) {
					const path = terminalPath( event.id );
					setWorkspaces( ( current ) => {
						const entry = Object.entries( current ).find( ( [ , workspace ] ) =>
							workspace.tabs.some( ( tab ) => tab.path === path )
						);
						if ( ! entry ) return current;
						const [ key, workspace ] = entry;
						const ids = workspace.tabs
							.filter( ( tab ) => tab.path === path )
							.map( ( tab ) => tab.id );
						return { ...current, [ key ]: closeTabs( ids )( workspace ) };
					} );
				} else if ( event.type === 'opened' && event.terminal.openedBy === 'agent' ) {
					// The agent's terminal gets a tab, so the user watches what it runs.
					const key = previewTabsKey( event.terminal.siteId );
					const open = openPath( terminalPath( event.terminal.id ) );
					setWorkspaces( ( current ) => ( {
						...current,
						[ key ]: open( current[ key ] ?? initialWorkspace( key ) ),
					} ) );
				}
			} ),
		[ connector, queryClient ]
	);
	// A terminal lives as long as a tab shows it.
	const shownTerminals = useRef( new Set< string >() );
	useEffect( () => {
		const shown = new Set(
			Object.values( workspaces )
				.flatMap( ( workspace ) => workspace.tabs )
				.flatMap( ( tab ) => getTerminalId( tab.path ) ?? [] )
		);
		for ( const id of shownTerminals.current ) {
			if ( ! shown.has( id ) ) void connector.terminals?.close( id );
		}
		shownTerminals.current = shown;
	}, [ workspaces, connector ] );
	const update = useCallback(
		(
			key: string,
			initial: PreviewTabWorkspace,
			change: ( workspace: PreviewTabWorkspace ) => PreviewTabWorkspace
		) => {
			setWorkspaces( ( current ) => {
				const before = current[ key ] ?? initial;
				const after = change( before );
				return current[ key ] === after ? current : { ...current, [ key ]: after };
			} );
		},
		[]
	);
	const value = useMemo( () => ( { workspaces, update } ), [ workspaces, update ] );
	return (
		<UpdateContext.Provider value={ update }>
			<Context.Provider value={ value }>{ children }</Context.Provider>
		</UpdateContext.Provider>
	);
}

function openPath( path: string | null, { reuse = false, background = false } = {} ) {
	const narrow = window.matchMedia( NARROW_WORKSPACE_QUERY ).matches;
	const id = crypto.randomUUID();
	return ( current: PreviewTabWorkspace ): PreviewTabWorkspace => {
		if ( narrow || ( reuse && current.tabs.length === 1 ) ) {
			if ( path === null ) return current;
			return {
				...current,
				tabs: current.tabs.map( ( tab ) =>
					tab.id === current.selectedId ? { ...tab, path, title: null } : tab
				),
			};
		}
		return {
			...current,
			tabs: [ ...current.tabs, { id, path, title: null } ],
			selectedId: background ? current.selectedId : id,
			focusRequest: current.focusRequest + ( background ? 0 : 1 ),
		};
	};
}

function closeTabs( ids: readonly string[] ) {
	const replacementId = crypto.randomUUID();
	return ( current: PreviewTabWorkspace ): PreviewTabWorkspace => {
		const index = current.tabs.findIndex( ( tab ) => tab.id === current.selectedId );
		const tabs = current.tabs.filter( ( tab ) => ! ids.includes( tab.id ) );
		if ( tabs.length === current.tabs.length ) return current;
		if ( ! tabs.length ) {
			return {
				...current,
				tabs: [ { id: replacementId, path: null, title: null } ],
				selectedId: replacementId,
			};
		}
		return {
			...current,
			tabs,
			selectedId: ids.includes( current.selectedId )
				? (
						current.tabs.slice( index + 1 ).find( ( tab ) => ! ids.includes( tab.id ) ) ??
						tabs.at( -1 )!
				  ).id
				: current.selectedId,
		};
	};
}

// Unlike usePreviewTabs, callers don't render again when tabs change.
export function useOpenPreviewTab( key: string ) {
	const update = useContext( UpdateContext );
	if ( ! update ) throw new Error( 'PreviewTabsProvider is required' );
	return ( path: string, { reuse = false } = {} ) =>
		update( key, initialWorkspace( key ), openPath( path, { reuse } ) );
}
export function usePreviewTabs( key: string, initialPath = '/' ) {
	const context = useContext( Context );
	if ( ! context ) throw new Error( 'PreviewTabsProvider is required' );
	const initial = useMemo( () => initialWorkspace( key, initialPath ), [ key, initialPath ] );
	const workspace = context.workspaces[ key ] ?? initial;
	const updateWorkspace = context.update;
	const update = useCallback(
		( change: ( workspace: PreviewTabWorkspace ) => PreviewTabWorkspace ) =>
			updateWorkspace( key, initial, change ),
		[ updateWorkspace, key, initial ]
	);
	const patch = useCallback(
		( id: string, patch: Partial< Pick< PreviewTab, 'path' | 'title' > > ) =>
			update( ( current ) => {
				const tab = current.tabs.find( ( tab ) => tab.id === id );
				if (
					! tab ||
					Object.entries( patch ).every(
						( [ field, value ] ) => tab[ field as keyof PreviewTab ] === value
					)
				)
					return current;
				return {
					...current,
					tabs: current.tabs.map( ( tab ) => ( tab.id === id ? { ...tab, ...patch } : tab ) ),
				};
			} ),
		[ update ]
	);
	const add = useCallback(
		( path: string | null = null, { background = false }: { background?: boolean } = {} ) => {
			update( openPath( path, { background } ) );
		},
		[ update ]
	);
	const select = ( id: string ) =>
		update( ( current ) =>
			current.selectedId === id || ! current.tabs.some( ( tab ) => tab.id === id )
				? current
				: { ...current, selectedId: id }
		);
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
