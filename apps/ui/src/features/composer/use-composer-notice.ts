import {
	ADD_PAYMENT_METHOD_URL,
	formatAiAccessRequiredHeadline,
	getStudioCodeAiAccessState,
	STUDIO_ASSISTANT_QUOTA_OFFLINE,
	STUDIO_CODE_DOCS_URL,
} from '@studio/common/lib/studio-assistant-quota';
import { useOffline } from '@studio/ds/hooks';
import { getProvider, type ProviderId } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { useEffect, useState } from 'react';
import { useConnector } from '@/data/core';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useOpenSettings } from '@/data/use-open-settings';
import type { ComposerNotice } from './notice-tab';

/**
 * Why this chat can't send right now, shown above the composer while the
 * transcript stays readable. WordPress.com requirements only apply to chats
 * on WordPress.com; the proxy stays the enforcement point, so an unknown
 * quota fails open. A chat on a local model sends offline.
 */
export function useComposerNotice(
	provider: ProviderId,
	siteId?: string
): ComposerNotice | undefined {
	const connector = useConnector();
	const openSettings = useOpenSettings();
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
	// A payment method added in the browser shows up once Studio is back in
	// front, which a desktop window reports only as focus.
	const needsPaymentMethod = provider === 'wpcom' && quota.data?.hasPaymentMethod === false;
	const { refetch: refetchQuota } = quota;
	useEffect( () => {
		if ( ! needsPaymentMethod ) {
			return;
		}
		const recheck = () => void refetchQuota();
		window.addEventListener( 'focus', recheck );
		return () => window.removeEventListener( 'focus', recheck );
	}, [ needsPaymentMethod, refetchQuota ] );

	const refresh = {
		label: __( 'Refresh' ),
		onClick: () => {
			void settings.refetch();
			void quota.refetch();
		},
	};
	const needsInternet = ! getProvider( provider ).ai?.local;
	if ( isOffline && needsInternet ) {
		return { message: __( 'You are offline. Reconnect to send a message.' ) };
	}
	if ( quotaError?.message === STUDIO_ASSISTANT_QUOTA_OFFLINE && needsInternet ) {
		return { message: __( 'You are offline. Reconnect to send a message.' ), action: refresh };
	}
	if ( settings.isLoading || ( provider === 'wpcom' && isUserLoading ) ) {
		return;
	}
	if ( settings.isError ) {
		return { message: __( 'Couldn’t load your AI provider.' ), action: refresh };
	}
	if ( provider !== 'wpcom' ) {
		return;
	}
	const connect = {
		kind: 'connect-provider' as const,
		label: __( 'Connect' ),
		onClick: () =>
			openSettings( 'providers', undefined, 'ai-providers', { intent: 'build', scope: siteId } ),
	};
	if ( ! user ) {
		return {
			message: __( 'Connect a provider to build and edit your site.' ),
			action: connect,
		};
	}
	if ( quotaError ) {
		return { message: __( 'AI usage is currently unavailable.' ), action: refresh };
	}
	if ( ! quota.data ) {
		return;
	}
	const access = getStudioCodeAiAccessState( quota.data );
	if ( access === 'blocked' ) {
		return {
			message: __( 'Connect a different provider to continue this chat.' ),
			action: connect,
		};
	}
	if ( access === 'not-enabled' ) {
		return {
			message: formatAiAccessRequiredHeadline( quota.data ),
			action: {
				label: __( 'Learn more' ),
				onClick: () => void connector.openExternalUrl( STUDIO_CODE_DOCS_URL ),
			},
		};
	}
	if ( ! quota.data.hasPaymentMethod ) {
		return {
			message: __( 'Add a payment method to use WordPress.com AI.' ),
			action: {
				label: __( 'Set up' ),
				onClick: () => void connector.openExternalUrl( ADD_PAYMENT_METHOD_URL ),
			},
		};
	}
}
