import { useEffect, useEffectEvent } from 'react';
import { usePushSite } from '@/data/queries/use-sync-site';
import type { AutoPushRequest } from './use-sync-connect-site-listener';

// Publishes the site the person just paid for. Mounted only once a checkout
// connects a site, so the app doesn't load the push hooks at startup.
export function SyncAutoPush( { request }: { request: AutoPushRequest } ) {
	const push = usePushSite();
	const start = useEffectEvent( ( { siteId, remoteSiteId }: AutoPushRequest ) =>
		push.mutate( {
			provider: 'wpcom',
			siteId,
			remoteSiteId,
			options: { optionsToSync: [ 'all' ] },
		} )
	);
	useEffect( () => start( request ), [ request ] );
	return null;
}
