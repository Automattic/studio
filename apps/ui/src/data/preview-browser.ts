// The preview tab on screen, for a command that comes from outside it, such as the agent's.
// One window shows one tab at a time, so the tab on screen holds the one slot.

export type PreviewBrowserCommandType = 'back' | 'forward' | 'reload';

// Runs the command, or returns false where the tab can't, as its toolbar button is then disabled.
type PreviewBrowserRunner = ( type: PreviewBrowserCommandType ) => boolean;

let onScreen: PreviewBrowserRunner | null = null;

export function registerPreviewBrowser( runner: PreviewBrowserRunner ): () => void {
	onScreen = runner;
	return () => {
		if ( onScreen === runner ) {
			onScreen = null;
		}
	};
}

export function runPreviewBrowserCommand( type: PreviewBrowserCommandType ): boolean {
	return onScreen?.( type ) ?? false;
}
