import { getProvider, type ProviderId } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect } from 'react';
import { useAiSettings, useConnectProvider } from '@/data/queries/use-ai-settings';
import { ProviderConnectDialog } from '@/features/account';
import { getProviderReplacementNotice } from '@/features/model-presentation';

export function ProviderSignIn( {
	provider,
	method,
	autoOpen,
	onClose,
	onConnected,
}: {
	provider: ProviderId;
	method: string;
	autoOpen?: boolean;
	onClose: () => void;
	onConnected?: () => void;
} ) {
	const { data: settings } = useAiSettings();
	const account = settings?.accounts[ provider ];
	const replacement = account?.connected
		? getProviderReplacementNotice( provider, account.method, method )
		: undefined;
	const { mutate, cancel, pending, isPending, error, confirmBrowserOpened } = useConnectProvider(
		provider,
		{ openBrowser: false, waitForBrowser: true }
	);
	const start = useCallback(
		() =>
			mutate(
				{ method },
				{
					onSuccess: () => {
						onClose();
						onConnected?.();
					},
				}
			),
		[ method, mutate, onClose, onConnected ]
	);
	useEffect( () => {
		start();
		return cancel;
	}, [ start, cancel ] );
	const names: Partial< Record< ProviderId, string > > = {
		openai: 'ChatGPT',
		xai: 'Grok Build',
		'github-copilot': 'GitHub',
	};
	const descriptor = getProvider( provider );
	const purpose =
		method === 'grok'
			? __( 'Use Grok models in chat with your Grok Build subscription.' )
			: descriptor.ai
			? __( 'Connect your account to use its AI models in chat.' )
			: undefined;
	return (
		<ProviderConnectDialog
			open
			autoOpen={ autoOpen && ! replacement }
			explicitCancel={ provider !== 'github-copilot' && method !== 'grok' }
			provider={ provider }
			service={ names[ provider ] ?? descriptor.label }
			purpose={ [ purpose, replacement ].filter( Boolean ).join( ' ' ) || undefined }
			pending={ pending }
			isPending={ isPending }
			error={ error?.message }
			onRetry={ start }
			onClose={ onClose }
			onBrowserOpened={ confirmBrowserOpened }
		/>
	);
}
