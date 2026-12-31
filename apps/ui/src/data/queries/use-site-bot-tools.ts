import { useMutation, useQuery } from '@tanstack/react-query';
import { useConnector } from '@/data/core';
import { SITE_CONVERSATIONS_QUERY_KEY } from './user-scoped-query-keys';
import type { SiteDetails } from '@/data/core';
import type { ToolPolicy } from '@studio/common/sites/bot-tools';

/** Which tools a bot on a live site may use, read each time it's asked for, and how to change them. */
export function useSiteBotTools( { id, liveRemote }: SiteDetails, agent: string ) {
	const connector = useConnector();
	const queryKey = [ ...SITE_CONVERSATIONS_QUERY_KEY, id, 'botTools', agent ];
	const run = async ( action: 'botTools' | 'setBotTools', input: Record< string, string > = {} ) =>
		( await connector.runSitesAction( liveRemote!.provider, action, {
			site: String( liveRemote!.site.id ),
			agent,
			...input,
		} ) ) as { policy: unknown };
	const tools = useQuery( {
		queryKey,
		queryFn: () => run( 'botTools' ),
		gcTime: 0,
		refetchOnWindowFocus: false,
		retry: false,
		meta: { persist: false },
	} );
	const save = useMutation( {
		mutationFn: ( policy: ToolPolicy | null ) =>
			run( 'setBotTools', { policy: JSON.stringify( policy ) } ),
	} );
	return { tools, save };
}
