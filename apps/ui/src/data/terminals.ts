import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import type { TerminalEvent, TerminalInfo, TerminalLook } from '@studio/common/lib/terminal/types';

// A preview tab shows one of the host's terminals, so a path that is no page on the site names it.
const TERMINAL_PATH_PREFIX = 'studio:terminal:';

export const terminalPath = ( id: string ) => `${ TERMINAL_PATH_PREFIX }${ id }`;

export function getTerminalId( path: string | null ): string | null {
	return path?.startsWith( TERMINAL_PATH_PREFIX )
		? path.slice( TERMINAL_PATH_PREFIX.length )
		: null;
}

const terminalQueryKey = ( id: string ) => [ 'terminal', id ] as const;

/** Whether the host has terminals and the experimental feature is on. */
export function useTerminalsAvailable(): boolean {
	const connector = useConnector();
	const { data: preferences } = useUserPreferences();
	return !! connector.terminals && preferences?.experimentalFeatures?.terminal === true;
}

/** A terminal's title and status, kept current by the host's events. Null once it is closed. */
export function useTerminal( id: string | null ) {
	const connector = useConnector();
	return useQuery( {
		queryKey: terminalQueryKey( id ?? '' ),
		queryFn: async (): Promise< TerminalInfo | null > =>
			( await connector.terminals?.snapshot( id! ) )?.terminal ?? null,
		enabled: !! id && !! connector.terminals,
		staleTime: Infinity,
		meta: { persist: false },
	} );
}

/** The look of the person's own terminal app, for the terminal tab to match. Null when unknown. */
export function useTerminalAppLook() {
	const connector = useConnector();
	return useQuery( {
		queryKey: [ 'terminal-look' ],
		queryFn: async (): Promise< TerminalLook | null > =>
			( await connector.terminals?.look() ) ?? null,
		enabled: !! connector.terminals,
		staleTime: 60_000,
		meta: { persist: false },
	} );
}

export function applyTerminalEvent( queryClient: QueryClient, event: TerminalEvent ) {
	if ( event.type === 'closed' ) {
		queryClient.setQueryData( terminalQueryKey( event.id ), null );
	} else if ( event.type !== 'data' ) {
		queryClient.setQueryData( terminalQueryKey( event.terminal.id ), event.terminal );
	}
}
