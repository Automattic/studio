import { ADD_PAYMENT_METHOD_URL } from '@studio/common/lib/studio-assistant-quota';
import { ClockAlertIcon, CloudIcon, ModelsIcon, UsageGaugeIcon } from '@studio/ds/icons';
import { CreditCardIcon, MailIcon, WifiOffIcon } from 'lucide-react';
import type { ProviderId } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { useState } from 'react';
import { useConnector } from '@/data/core';
import { useChatAvailability } from '@/data/queries/use-chat-availability';
import { isPreviewExpired, PREVIEW_EXPIRATION_URL } from '@/data/live-preview';
import { useOpenSettings } from '@/data/use-open-settings';
import { useHostingActivation } from '@/features/remote-site-picker';
import type { ComposerNotice } from './notice-tab';
import type { SiteDetails } from '@/data/core';

/**
 * Why this chat can't send right now, shown above the composer while the
 * transcript stays readable. WordPress.com requirements only apply to chats
 * on WordPress.com; the proxy stays the enforcement point, so an unknown
 * quota fails open. A chat on a local model sends offline. A live site can need something done on
 * its provider first.
 */
export function useComposerNotice(
	provider: ProviderId,
	site?: SiteDetails
): ComposerNotice | undefined {
	const connector = useConnector();
	const openSettings = useOpenSettings();
	const { reason, refresh } = useChatAvailability( provider );
	const [ retrying, setRetrying ] = useState( false );
	const retry = {
		label: __( 'Retry' ),
		loading: retrying,
		onClick: async () => {
			setRetrying( true );
			try {
				// An offline check can fail before the spinner paints.
				await Promise.all( [
					refresh(),
					new Promise( ( resolve ) => setTimeout( resolve, 500 ) ),
				] );
			} finally {
				setRetrying( false );
			}
		},
	};
	const hosting = useHostingActivation( {
		provider: site?.liveRemote?.provider ?? 'wpcom',
		site: site?.liveIssue ? site.liveRemote?.site : undefined,
		action: site?.liveIssue?.link,
		localSiteId: site?.id,
	} );
	if ( reason === 'offline' || reason === 'quota-offline' ) {
		return {
			message: __( 'You’re offline.' ),
			icon: WifiOffIcon,
			tourReason: 'offline',
			tourTitle: __( 'You’re offline' ),
			tourDescription: __( 'Reconnect to send your first prompt.' ),
			action: retry,
		};
	}
	const preview = site?.liveRemote?.site.preview;
	if ( preview && isPreviewExpired( preview ) ) {
		const { launchUrl } = preview;
		return {
			icon: ClockAlertIcon,
			message: __( 'This preview is expired.' ),
			action: {
				label: launchUrl ? __( 'Launch' ) : __( 'Learn more' ),
				onClick: () => void connector.openExternalUrl( launchUrl || PREVIEW_EXPIRATION_URL ),
			},
		};
	}
	if ( hosting.progress ) {
		return { icon: CloudIcon, message: hosting.progress, dialog: hosting.dialog };
	}
	if ( site?.liveIssue ) {
		const { link } = hosting;
		if ( hosting.failure ) {
			return {
				message: hosting.failure.join( ' ' ),
				action: link && {
					label: link.title,
					onClick: () => void connector.openExternalUrl( link.url ),
				},
			};
		}
		if ( hosting.canActivate || hosting.checking || hosting.confirming ) {
			return {
				icon: CloudIcon,
				message: site.liveIssue.message,
				action: { label: __( 'Activate' ), onClick: () => void hosting.start() },
				dialog: hosting.dialog,
			};
		}
		const issueLink = site.liveIssue.link;
		return {
			icon: CloudIcon,
			message: site.liveIssue.message,
			action: {
				label: issueLink.title,
				onClick: () => void connector.openExternalUrl( issueLink.url ),
			},
		};
	}
	if ( reason === 'settings-error' ) {
		return {
			message: __( 'Couldn’t load your AI provider.' ),
			icon: ModelsIcon,
			tourReason: 'provider_error',
			tourTitle: __( 'Couldn’t reach your provider' ),
			tourDescription: __( 'Try again. If it keeps failing, check your provider settings.' ),
			action: retry,
		};
	}
	const openModels = () =>
		openSettings( 'providers', undefined, 'ai-providers', { intent: 'build', scope: site?.id } );
	if ( reason === 'signed-out' ) {
		return {
			icon: ModelsIcon,
			tourReason: 'connect',
			tourTitle: __( 'Get ready to chat' ),
			tourDescription: __(
				'Sign in with your AI subscription or start with WordPress.com. Chat to make changes.'
			),
			message: __( 'No AI provider connected.' ),
			action: { label: __( 'Connect' ), onClick: openModels },
		};
	}
	if ( reason === 'quota-error' ) {
		return {
			message: __( 'AI usage is currently unavailable.' ),
			icon: UsageGaugeIcon,
			tourReason: 'quota_error',
			tourTitle: __( 'AI is unavailable right now' ),
			tourDescription: __( 'Give it a moment, then try again.' ),
			action: retry,
		};
	}
	if ( reason === 'blocked' || reason === 'not-enabled' ) {
		return {
			message: __( 'Use another AI provider.' ),
			icon: ModelsIcon,
			tourReason: 'provider_blocked',
			tourTitle: __( 'Switch providers' ),
			tourDescription: __(
				'Your current provider isn’t available here. Connect another to keep editing through chat.'
			),
			action: { label: __( 'View models' ), onClick: openModels },
		};
	}
	if ( reason === 'email-unverified' ) {
		return {
			message: __( 'Verify your WordPress.com email.' ),
			icon: MailIcon,
			tourReason: 'verify_email',
			tourTitle: __( 'Verify your email' ),
			tourDescription: __(
				'Open the verification email from WordPress.com and follow its link, then come back.'
			),
			action: retry,
		};
	}
	if ( reason === 'payment-required' ) {
		return {
			message: __( 'No payment method.' ),
			icon: CreditCardIcon,
			tourReason: 'payment_method',
			tourTitle: __( 'Add a payment method' ),
			tourDescription: __(
				'WordPress.com AI needs a payment method on file before you can send a message.'
			),
			action: {
				label: __( 'Add method' ),
				onClick: () => void connector.openExternalUrl( ADD_PAYMENT_METHOD_URL ),
			},
		};
	}
	if ( reason === 'no-usable-model' ) {
		return {
			message: __( 'Paid credits required.' ),
			icon: ModelsIcon,
			tourReason: 'credits',
			tourTitle: __( 'Your models need credits' ),
			tourDescription: __( 'Add AI credits, or turn on another model in Settings.' ),
			action: {
				label: __( 'Add credits' ),
				onClick: () => openSettings( 'usage', undefined, 'add-credits' ),
			},
		};
	}
}
