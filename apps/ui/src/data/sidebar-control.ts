// The sidebar on screen, for a command that comes from outside it, such as the agent's.

interface SidebarControl {
	open: boolean;
	// Missing while a dialog is open, as the sidebar's own toggle then does nothing.
	toggle?: () => void;
}

let onScreen: SidebarControl | null = null;

export function registerSidebar( sidebar: SidebarControl ): () => void {
	onScreen = sidebar;
	return () => {
		if ( onScreen === sidebar ) {
			onScreen = null;
		}
	};
}

export function getSidebar(): SidebarControl | null {
	return onScreen;
}
