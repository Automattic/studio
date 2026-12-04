import {
	ADD_PAYMENT_METHOD_URL,
	formatAiAccessRequiredHeadline,
	STUDIO_CODE_DOCS_URL,
} from '@studio/common/lib/studio-assistant-quota';
import type { ProviderId } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useChatAvailability } from '@/data/queries/use-chat-availability';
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
	const { reason, quota, refresh: refetch } = useChatAvailability( provider );
	const refresh = { label: __( 'Refresh' ), onClick: refetch };
	if ( reason === 'offline' )
		return { message: __( 'You are offline. Reconnect to send a message.' ) };
	if ( reason === 'quota-offline' )
		return { message: __( 'You are offline. Reconnect to send a message.' ), action: refresh };
	if ( reason === 'settings-error' )
		return { message: __( 'Couldn’t load your AI provider.' ), action: refresh };
	const connect = {
		label: __( 'Connect' ),
		onClick: () =>
			openSettings( 'providers', undefined, 'ai-providers', { intent: 'build', scope: siteId } ),
	};
	if ( reason === 'signed-out' ) {
		return {
			message: __( 'Connect a provider to build and edit your site.' ),
			action: connect,
		};
	}
	if ( reason === 'quota-error' ) {
		return { message: __( 'AI usage is currently unavailable.' ), action: refresh };
	}
	if ( ! quota ) {
		return;
	}
	if ( reason === 'blocked' ) {
		return {
			message: __( 'Connect a different provider to continue this chat.' ),
			action: connect,
		};
	}
	if ( reason === 'not-enabled' ) {
		return {
			message: formatAiAccessRequiredHeadline( quota ),
			action: {
				label: __( 'Learn more' ),
				onClick: () => void connector.openExternalUrl( STUDIO_CODE_DOCS_URL ),
			},
		};
	}
	if ( reason === 'payment-required' ) {
		return {
			message: __( 'Add a payment method to use WordPress.com AI.' ),
			action: {
				label: __( 'Set up' ),
				onClick: () => void connector.openExternalUrl( ADD_PAYMENT_METHOD_URL ),
			},
		};
	}
}
