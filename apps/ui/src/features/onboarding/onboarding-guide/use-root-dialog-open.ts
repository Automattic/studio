import { useSearch } from '@tanstack/react-router';
import { useUsageNoticePending } from '@/data/queries/use-usage-notice';

/**
 * Whether Settings, Add site or the usage notice is open, or the notice may still open. Settings
 * and Add site open from the root search, deep links included, and a guide waits for them to close
 * rather than covering them.
 */
export function useRootDialogOpen(): boolean {
	const { settings, addSite } = useSearch( { strict: false } ) as {
		settings?: string;
		addSite?: string;
	};
	const usageNotice = useUsageNoticePending();
	return !! ( settings || addSite ) || usageNotice.isPending || usageNotice.data === true;
}
