import {
	formatFreeAllowanceLeft,
	getAiCreditStatus,
	getStudioCodeAiAccessState,
} from '@studio/common/lib/studio-assistant-quota';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { __, _n, sprintf } from '@wordpress/i18n';
import {
	creditNoticeDismissalKey,
	useStudioAssistantQuota,
} from '@/data/queries/use-assistant-quota';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useUserLocale } from '@/data/queries/use-user-locale';
import type { ComposerNotice } from './notice-tab';

export function useLowCreditNotice(
	enabled: boolean,
	addCredits: () => void
): ComposerNotice | undefined {
	const queryClient = useQueryClient();
	const { data: user } = useAuthUser();
	const { data: quota, isError } = useStudioAssistantQuota();
	const locale = useUserLocale();
	const key = creditNoticeDismissalKey( user?.id );
	const { data: dismissed } = useQuery( {
		queryKey: key,
		queryFn: () => false,
		initialData: false,
		staleTime: Infinity,
		gcTime: Infinity,
		meta: { persist: false },
	} );
	if (
		! enabled ||
		dismissed ||
		isError ||
		! quota ||
		! quota.hasPaymentMethod ||
		getStudioCodeAiAccessState( quota ) !== 'available'
	) {
		return;
	}
	const status = getAiCreditStatus( quota );
	if ( status.state !== 'low' ) {
		return;
	}
	const isFree = status.pool.kind === 'free';
	return {
		creditIndicator: isFree ? status.fraction : 'purchased',
		message: isFree
			? formatFreeAllowanceLeft( status.fraction, locale )
			: /* translators: %s: number of purchased WordPress.com credits remaining. */
			  sprintf(
					_n( '%s credit', '%s credits', status.pool.remaining ),
					new Intl.NumberFormat( locale ).format( status.pool.remaining )
			  ),
		action: { label: __( 'Add credits' ), onClick: addCredits },
		onDismiss: () => queryClient.setQueryData( key, true ),
	};
}
