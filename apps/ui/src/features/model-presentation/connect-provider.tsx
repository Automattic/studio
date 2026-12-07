import { Menu } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { getProvider, needsHost, type ProviderId, type AiProviderId } from '@studio/providers';
import { SETTINGS_AI_PROVIDER_IDS } from '@/data/settings-sections';
import { createPendingSlot } from '@/lib/pending-slot';
import { ModelProviderIcon } from './icon';

export const pendingProviderConnection = createPendingSlot< AiProviderId >();

export function getProviderConnectMethods( id: ProviderId, loopbackSignIn: boolean ) {
	return (
		getProvider( id ).account?.methods.filter(
			( method ) => method.kind !== 'redirect' && ( loopbackSignIn || ! needsHost( method ) )
		) ?? []
	);
}

export function getConnectableAiProviders( loopbackSignIn: boolean ) {
	return SETTINGS_AI_PROVIDER_IDS.filter(
		( id ) => id === 'wpcom' || getProviderConnectMethods( id, loopbackSignIn ).length > 0
	);
}
export function ConnectProviderItems( {
	providers,
	onConnect,
}: {
	providers: AiProviderId[];
	onConnect: ( id: AiProviderId ) => void;
} ) {
	const offline = useOffline();
	return providers.map( ( id ) => (
		<Menu.Item
			data-has-icon
			key={ id }
			disabled={ offline && id !== 'local-llm' }
			onClick={ () => onConnect( id ) }
		>
			<ModelProviderIcon provider={ id } />
			{ getProvider( id ).label }
		</Menu.Item>
	) );
}
