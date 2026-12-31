import type { QueryClient } from '@tanstack/react-query';
import type { TerminalEvent } from '@studio/common/lib/terminal/types';

// A preview tab shows one of the host's terminals, so a path that is no page on the site names it.
const TERMINAL_PATH_PREFIX = 'studio:terminal:';

export const terminalPath = ( id: string ) => `${ TERMINAL_PATH_PREFIX }${ id }`;

export function getTerminalId( path: string | null ): string | null {
	return path?.startsWith( TERMINAL_PATH_PREFIX )
		? path.slice( TERMINAL_PATH_PREFIX.length )
		: null;
}

export const terminalQueryKey = ( id: string ) => [ 'terminal', id ] as const;

export function applyTerminalEvent( queryClient: QueryClient, event: TerminalEvent ) {
	if ( event.type === 'closed' ) {
		queryClient.setQueryData( terminalQueryKey( event.id ), null );
	} else if ( event.type !== 'data' ) {
		queryClient.setQueryData( terminalQueryKey( event.terminal.id ), event.terminal );
	}
}
