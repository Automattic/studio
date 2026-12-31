import { __, sprintf } from '@wordpress/i18n';
import { getProvider } from './registry';
import type { ProviderId, RefusedCredentials } from './types';

/** Says that the provider refused the key or sign-in, in `message` when it has its own words. */
export function refusedCredentials(
	provider: ProviderId,
	credential: 'api-key' | 'sign-in',
	message?: string
): RefusedCredentials {
	const { label } = getProvider( provider );
	return {
		refusedBy: provider,
		message:
			message ??
			sprintf(
				credential === 'api-key'
					? /* translators: %1$s: an AI provider, such as Anthropic */
					  __( '%1$s rejected the API key. Connect %1$s again in Settings.' )
					: /* translators: %1$s: an AI provider, such as Anthropic */
					  __( '%1$s no longer accepts your sign-in. Connect %1$s again in Settings.' ),
				label
			),
	};
}

/** Whether a stream error is a 401, which pi's streams put first or after the API's name. */
export function isUnauthorizedError( message: string ): boolean {
	return /^(?:[\w -]+ API error \()?401\b/.test( message );
}
