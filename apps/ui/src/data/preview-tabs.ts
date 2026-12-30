import { NARROW_WORKSPACE_QUERY } from '@/data/resizable-panels';

// The tabs of the panel beside the chat, as plain data. They live in the app's UI store
// (`use-session-ui`), which applies the changes below.
export interface PreviewTab {
	thumbnail?: { path: string; image: string };
	id: string;
	path: string | null;
	title: string | null;
	// A name given to the tab, shown in place of the page's title whatever page it shows.
	name?: string;
}
export interface PreviewTabWorkspace {
	tabs: PreviewTab[];
	selectedId: string;
	focusRequest: number;
}
// By `previewTabsKey`.
export type PreviewTabWorkspaces = Record< string, PreviewTabWorkspace >;
export type PreviewTabChange = ( workspace: PreviewTabWorkspace ) => PreviewTabWorkspace;

export const initialWorkspace = ( key: string, path = '/' ): PreviewTabWorkspace => ( {
	tabs: [ { id: `${ key }:initial`, path, title: null } ],
	selectedId: `${ key }:initial`,
	focusRequest: 0,
} );
export const previewTabsKey = ( siteId: string, liveUrl?: string ) =>
	`${ siteId }:${ liveUrl ?? 'local' }`;

export function forgetSiteTabs(
	workspaces: PreviewTabWorkspaces,
	siteId: string
): PreviewTabWorkspaces {
	const kept = Object.entries( workspaces ).filter(
		( [ key ] ) => ! key.startsWith( `${ siteId }:` )
	);
	return kept.length === Object.keys( workspaces ).length ? workspaces : Object.fromEntries( kept );
}

// A stopped site's tab on screen goes back to the site's home.
export function resetStoppedSiteTab(
	workspaces: PreviewTabWorkspaces,
	siteId: string
): PreviewTabWorkspaces {
	const key = previewTabsKey( siteId );
	const workspace = workspaces[ key ];
	if ( ! workspace ) return workspaces;
	return {
		...workspaces,
		[ key ]: {
			...workspace,
			tabs: workspace.tabs.map( ( tab ) =>
				tab.id === workspace.selectedId ? { ...tab, path: '/', title: null } : tab
			),
		},
	};
}

export function openPath(
	path: string | null,
	{ reuse = false, background = false } = {}
): PreviewTabChange {
	const narrow = window.matchMedia( NARROW_WORKSPACE_QUERY ).matches;
	const id = crypto.randomUUID();
	return ( current: PreviewTabWorkspace ): PreviewTabWorkspace => {
		if ( narrow || ( reuse && current.tabs.length === 1 ) ) {
			if ( path === null ) return current;
			return {
				...current,
				tabs: current.tabs.map( ( tab ) =>
					tab.id === current.selectedId ? { ...tab, path, title: null, name: undefined } : tab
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

export function patchTab(
	id: string,
	patch: Partial< Pick< PreviewTab, 'path' | 'title' | 'name' > >
): PreviewTabChange {
	return ( current ) => {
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
	};
}

export function selectTab( id: string ): PreviewTabChange {
	return ( current ) =>
		current.selectedId === id || ! current.tabs.some( ( tab ) => tab.id === id )
			? current
			: { ...current, selectedId: id };
}

// Closing the last tab leaves a blank one in its place.
export function closeTabs( ids: readonly string[] ): PreviewTabChange {
	const replacementId = crypto.randomUUID();
	return ( current ) => {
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
