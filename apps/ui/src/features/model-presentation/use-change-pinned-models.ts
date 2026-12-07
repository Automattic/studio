import { errorMessage, toast } from '@/data/app-messages';
import { useSaveUserPreferences } from '@/data/queries/use-user-preferences';
import type { PinnedModelChange } from '@studio/common/lib/user-settings/pinned-models';

export function useChangePinnedModels() {
	const save = useSaveUserPreferences();
	return {
		ready: ! save.isPending,
		update: ( pinnedModelChange: PinnedModelChange, onSuccess?: () => void ) =>
			save.mutate(
				{ pinnedModelChange },
				{ onSuccess, onError: ( error ) => toast.error( errorMessage( error ) ) }
			),
	};
}
