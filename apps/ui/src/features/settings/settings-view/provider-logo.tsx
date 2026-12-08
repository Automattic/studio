import { ProviderLogo as DefaultProviderLogo } from '@/features/account';
import { AppIcon } from '@/features/sites';
import type { ProviderId } from '@studio/providers';

export function ProviderLogo( { provider, method }: { provider: ProviderId; method?: string } ) {
	if ( provider === 'xai' && method === 'grok' ) {
		return <DefaultProviderLogo provider={ provider } method={ method } />;
	}
	return <AppIcon app={ provider } fallback={ <DefaultProviderLogo provider={ provider } /> } />;
}
