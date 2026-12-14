import { Menu } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import {
	getProvider,
	getProviderAccountLabel,
	needsHost,
	type ProviderId,
	type AiProviderId,
} from '@studio/providers';
import { SETTINGS_AI_PROVIDER_IDS } from '@/data/settings-sections';
import { createPendingSlot } from '@/lib/pending-slot';
import { ModelProviderIcon } from './icon';
import type { Connector } from '@/data/core';
import type { AiSettings } from '@studio/common/lib/ai-settings';

export type ProviderConnectionRequest = {
	provider: AiProviderId;
	method?: string;
	returnFocus: HTMLElement | null;
};

export const pendingProviderConnection = createPendingSlot< ProviderConnectionRequest >();

export function getProviderReplacementNotice(
	provider: ProviderId,
	currentMethod?: string,
	nextMethod?: string
) {
	if ( ! currentMethod || ! nextMethod || currentMethod === nextMethod ) return undefined;
	if ( provider === 'openai' ) {
		if ( nextMethod === 'chatgpt' )
			return __( 'Signing in replaces the connected OpenAI API key.' );
		if ( nextMethod === 'api-key' )
			return __( 'Connecting replaces the connected ChatGPT account.' );
	}
	if ( provider === 'xai' ) {
		if ( nextMethod === 'grok' ) return __( 'Signing in replaces the connected xAI API key.' );
		if ( nextMethod === 'api-key' )
			return __( 'Connecting replaces the connected Grok Build account.' );
	}
	return undefined;
}

export function getProviderConnectMethods( id: ProviderId, loopbackSignIn: boolean ) {
	return (
		getProvider( id ).account?.methods.filter(
			( method ) => method.kind !== 'redirect' && ( loopbackSignIn || ! needsHost( method ) )
		) ?? []
	);
}

// A host with no local sites (`localSites`) keeps no provider accounts: it runs on WordPress.com.
export function getConnectableAiProviders( {
	loopbackSignIn,
	localSites,
}: Pick< Connector[ 'capabilities' ], 'loopbackSignIn' | 'localSites' > ) {
	return SETTINGS_AI_PROVIDER_IDS.filter(
		( id ) =>
			id === 'wpcom' || ( localSites && getProviderConnectMethods( id, loopbackSignIn ).length > 0 )
	);
}
export function getAiProviderOptions(
	providers: readonly AiProviderId[],
	loopbackSignIn: boolean
) {
	return providers
		.flatMap< { id: AiProviderId; method?: string; label: string } >( ( id ) =>
			id === 'openai' || id === 'xai'
				? getProviderConnectMethods( id, loopbackSignIn ).map( ( { id: method } ) => ( {
						id,
						method,
						label: getProviderAccountLabel( id, method ),
				  } ) )
				: [ { id, label: getProviderAccountLabel( id ) } ]
		)
		.sort(
			( a, b ) =>
				Number( a.id === 'local-llm' ) - Number( b.id === 'local-llm' ) ||
				a.label.localeCompare( b.label )
		);
}

export function getAvailableAiProviderOptions(
	providers: readonly AiProviderId[],
	loopbackSignIn: boolean,
	settings?: AiSettings
) {
	if ( ! settings ) return [];
	return getAiProviderOptions( providers, loopbackSignIn ).filter( ( { id, method } ) => {
		const account = settings.accounts[ id ];
		return ! account.connected || ( !! method && account.method !== method );
	} );
}

export function ConnectProviderItems( {
	options,
	onConnect,
}: {
	options: ReturnType< typeof getAiProviderOptions >;
	onConnect: ( id: AiProviderId, method?: string ) => void;
} ) {
	const offline = useOffline();
	return options.map( ( { id, method, label } ) => (
		<Menu.Item
			data-has-icon
			key={ method ? id + ':' + method : id }
			disabled={ offline && id !== 'local-llm' }
			onClick={ () => onConnect( id, method ) }
		>
			<ModelProviderIcon provider={ id } method={ method } />
			{ label }
		</Menu.Item>
	) );
}
