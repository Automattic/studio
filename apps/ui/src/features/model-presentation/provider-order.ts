import { getProvider, type ProviderId } from '@studio/providers';

export function compareProviders( a: ProviderId, b: ProviderId, preferred?: ProviderId | null ) {
	return (
		Number( a === 'local-llm' ) - Number( b === 'local-llm' ) ||
		Number( b === preferred ) - Number( a === preferred ) ||
		getProvider( a ).label.localeCompare( getProvider( b ).label )
	);
}
