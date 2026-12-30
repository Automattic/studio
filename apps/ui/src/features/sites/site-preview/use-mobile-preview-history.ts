import { useState } from 'react';
import { getSiteTool } from '@/features/sites/site-tools';
import { getPreviewRealm, getRealmNavigationPath } from './address-bar';
import { resolvePreviewUrl, type BrowserNavigationState } from './browser-state';
import type { BrowserShortcutCommand } from '@studio/agent/protocol/inspector/page-script';

const HISTORY_LIMIT = 100;

type History = { paths: string[]; index: number };

// Each webview has its own history. Frames, Email log and Design System don't
// expose one, so the single mobile preview follows the paths shared by them all.
export function useMobilePreviewHistory( {
	enabled,
	path,
	siteUrl,
	live,
	onPathChange,
	surfaceState,
	sendCommand,
	jump,
}: {
	enabled: boolean;
	path: string;
	siteUrl: string;
	live: boolean;
	onPathChange?: ( path: string ) => void;
	surfaceState: BrowserNavigationState;
	sendCommand: ( command: BrowserShortcutCommand ) => void;
	jump: ( index: number ) => void;
} ) {
	const [ history, setHistory ] = useState< History | null >( null );
	if ( ! enabled ) {
		if ( history ) setHistory( null );
		return { browserState: surfaceState, sendBrowserCommand: sendCommand, goToHistoryIndex: jump };
	}

	const urlFor = ( target: string ) => resolvePreviewUrl( siteUrl, target, live );
	const { paths, index } = history ?? { paths: [ '/' ], index: 0 };
	const current = paths[ index ];
	if ( ! history || current !== path ) {
		// The login redirect and its destination are one visit.
		const redirected =
			current.startsWith( '/studio-auto-login' ) &&
			getRealmNavigationPath( path, siteUrl ) === current;
		if ( redirected || urlFor( current ) === urlFor( path ) ) {
			const next = [ ...paths ];
			next[ index ] = path;
			setHistory( { paths: next, index } );
		} else {
			const next = [ ...paths.slice( Math.max( 0, index + 2 - HISTORY_LIMIT ), index + 1 ), path ];
			setHistory( { paths: next, index: next.length - 1 } );
		}
	}

	const goToHistoryIndex = ( target: number ) => {
		if ( target === index || ! paths[ target ] ) return;
		setHistory( { paths, index: target } );
		onPathChange?.( paths[ target ] );
	};
	const sendBrowserCommand = ( command: BrowserShortcutCommand ) => {
		if ( command === 'reload' ) sendCommand( command );
		else goToHistoryIndex( index + ( command === 'back' ? -1 : 1 ) );
	};
	const browserState = {
		...surfaceState,
		canGoBack: index > 0,
		canGoForward: index < paths.length - 1,
		activeHistoryIndex: index,
		historyEntries: paths.map( ( entry, i ) => {
			const realm = getPreviewRealm( entry );
			const tool = realm === 'email' || realm === 'design' || realm === 'terminal';
			return {
				index: i,
				url: tool ? '' : urlFor( entry ),
				title: tool ? getSiteTool( realm ).label : '',
			};
		} ),
	};
	return { browserState, sendBrowserCommand, goToHistoryIndex };
}
