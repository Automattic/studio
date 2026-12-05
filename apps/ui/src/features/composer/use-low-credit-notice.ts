import {
	formatCreditPercentage,
	getAiCreditStatus,
	getStudioCodeAiAccessState,
} from '@studio/common/lib/studio-assistant-quota';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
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
	const percent = formatCreditPercentage( status.fraction, locale );
	return {
		remainingCreditFraction: status.fraction,
		message:
			status.pool.kind === 'free'
				? /* translators: %s: percentage of the one-time free allowance left. */
				  sprintf( __( '%s of your free WordPress.com allowance left.' ), percent )
				: /* translators: %s: percentage of the purchased balance left since the last top-up. */
				  sprintf( __( '%s of your purchased WordPress.com credits left.' ), percent ),
		action: { label: __( 'Add credits' ), onClick: addCredits },
		onDismiss: () => queryClient.setQueryData( key, true ),
	};
}
