import { useQuery } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { terminalQueryKey } from '@/data/terminal-state';
import type { TerminalInfo, TerminalLook } from '@studio/common/lib/terminal/types';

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
