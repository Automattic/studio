import {
	canUsePaidAiModels,
	getStudioCodeAiAccessState,
	STUDIO_ASSISTANT_QUOTA_OFFLINE,
} from '@studio/common/lib/studio-assistant-quota';
import { useOffline } from '@studio/ds/hooks';
import { getAiModels, getProvider, type ProviderId } from '@studio/providers';
import { useEffect, useState } from 'react';
import { useAiSettings } from './use-ai-settings';
import { useStudioAssistantQuota } from './use-assistant-quota';
import { useAuthUser } from './use-auth-user';

export function useChatAvailability( provider: ProviderId ) {
	const isOffline = useOffline();
	const { data: user, isLoading: isUserLoading } = useAuthUser();
	const settings = useAiSettings();
	const quota = useStudioAssistantQuota();
	// Refetching a failed check (opening the model picker does) clears its
	// error through every retry; the failure stands until one succeeds.
	const [ settledQuotaError, setSettledQuotaError ] = useState( quota.error );
	if ( ! quota.isFetching && quota.error !== settledQuotaError ) {
		setSettledQuotaError( quota.error );
	}
	const quotaError = quota.error ?? settledQuotaError;
	// An email verified or a payment method added in the browser shows up once
	// Studio is back in front, which a desktop window reports only as focus.
	const needsAccountStep =
		provider === 'wpcom' &&
		( quota.data?.emailVerified === false || quota.data?.hasPaymentMethod === false );
	const { refetch: refetchQuota } = quota;
	useEffect( () => {
		if ( ! needsAccountStep ) {
			return;
		}
		const recheck = () => void refetchQuota();
		window.addEventListener( 'focus', recheck );
		return () => window.removeEventListener( 'focus', recheck );
	}, [ needsAccountStep, refetchQuota ] );

	const reason = () => {
		const needsInternet = ! getProvider( provider ).ai?.local;
		if ( isOffline && needsInternet ) return 'offline';
		if ( quotaError?.message === STUDIO_ASSISTANT_QUOTA_OFFLINE && needsInternet )
			return 'quota-offline';
		// A failed settings query goes back to loading while Retry runs.
		if ( settings.isLoading ) return settings.isFetched ? 'settings-error' : 'loading';
		if ( provider === 'wpcom' && isUserLoading ) return 'loading';
		if ( settings.isError ) return 'settings-error';
		if ( provider !== 'wpcom' ) return;
		if ( ! user ) return 'signed-out';
		if ( quotaError ) return 'quota-error';
		if ( quota.isLoading && ! quota.isFetched ) return 'loading';
		if ( ! quota.data ) return;
		const access = getStudioCodeAiAccessState( quota.data );
		if ( access === 'blocked' || access === 'not-enabled' ) return access;
		if ( quota.data.emailVerified === false ) return 'email-unverified';
		if ( ! quota.data.hasPaymentMethod ) return 'payment-required';
		// Every model the account has turned on is a paid one it can't run.
		const account = settings.data?.accounts.wpcom;
		const enabled = getAiModels( 'wpcom', account?.connected ? account : undefined );
		if (
			enabled.every( ( model ) => model.requiresPaidAiCredits ) &&
			! canUsePaidAiModels( quota.data, user.email )
		)
			return 'no-usable-model';
	};
	return {
		reason: reason(),
		quota: quota.data,
		refresh: () => Promise.all( [ settings.refetch(), user && quota.refetch() ] ),
	};
}
