import { isSiteIncomplete, useIsSiteBusy, useSiteOperation } from '@/data/queries/use-sites';
import { useSiteSyncActivity } from '@/data/sync-activity';
import type { SiteDetails } from '@/data/core';

export function useSiteLifecycleState(
	site: SiteDetails,
	isStarting: boolean,
	isStopping: boolean
) {
	const siteBusy = useIsSiteBusy( site );
	const activity = useSiteSyncActivity( site.id );
	const isSyncPending = activity?.kind === 'pending' && activity.direction !== 'preview';
	const operation = useSiteOperation( site );
	const exportingPreview =
		operation === 'export' && activity?.kind === 'pending' && activity.direction === 'preview';
	const starting = operation === 'start' || ( isStarting && ! operation );
	const stoppingStart = starting && ( isStopping || site.operation?.cancelRequested === true );
	const canStopStart =
		starting &&
		! stoppingStart &&
		! isSyncPending &&
		( isStarting || site.operation?.cancelRequested === false );
	const visuallyStopped = ( ! stoppingStart && isStopping ) || operation === 'stop';
	// A running site can still be stopped; a stopped one can't start until a pull finishes it.
	const startBlocked = isSiteIncomplete( site ) && ! site.running && ! starting;
	return {
		startBlocked,
		activity,
		isSyncPending,
		operation,
		starting,
		stoppingStart,
		canStopStart,
		visuallyStopped,
		visualBusy: isSyncPending || ( siteBusy && ! visuallyStopped && ! exportingPreview ),
		visualRunning: !! site.running && ! visuallyStopped,
		disabled: ( ( siteBusy || isSyncPending ) && ! canStopStart ) || startBlocked,
	};
}
