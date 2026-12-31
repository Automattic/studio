import { createContext, useContext, type MouseEvent, type ReactNode } from 'react';

// True whenever the sidebar isn't docked beside the content: collapsed, or
// shown as an overlay on a small window. Headers then carry the sidebar toggle.
export const SidebarCollapsedContext = createContext( false );

export function useSidebarCollapsed(): boolean {
	return useContext( SidebarCollapsedContext );
}

// Whether the sidebar is showing, docked or as an overlay.
export const SidebarOpenContext = createContext( true );

export function useSidebarOpen(): boolean {
	return useContext( SidebarOpenContext );
}

export const SidebarToggleContext = createContext< ( ( event?: MouseEvent ) => void ) | undefined >(
	undefined
);

export function useToggleSidebar() {
	return useContext( SidebarToggleContext );
}

export type SidebarFlyoutState = 'closed' | 'hover' | 'open';
export const SidebarFlyoutContext = createContext< SidebarFlyoutState >( 'closed' );

export function useSidebarFlyout() {
	return useContext( SidebarFlyoutContext );
}

export const SidebarHeaderActionContext = createContext< ReactNode >( null );
