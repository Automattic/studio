import { useCallback, useState, useSyncExternalStore } from 'react';
import { useConnector } from '@/data/core';
import { useConnectProvider } from '@/data/queries/use-ai-settings';
import {
	getProviderConnectMethods,
	pendingProviderConnection,
	type ProviderConnectionRequest,
} from '@/features/model-presentation';
import { ProviderSignIn } from './provider-sign-in';
import { ModelProviderFormDialog } from './settings-view/model-provider-form-dialog';

export function StandaloneProviderConnection() {
	const request = useSyncExternalStore(
		pendingProviderConnection.subscribe,
		pendingProviderConnection.getSnapshot
	);
	return (
		request && (
			<ModelConnection key={ request.provider + ':' + request.method } request={ request } />
		)
	);
}

function ModelConnection( { request }: { request: ProviderConnectionRequest } ) {
	const { provider, method, returnFocus } = request;
	const { capabilities } = useConnector();
	const methods = getProviderConnectMethods( provider, capabilities.loopbackSignIn );
	const initial = method
		? methods.find( ( item ) => item.id === method )
		: methods.length === 1
		? methods[ 0 ]
		: undefined;
	const [ signIn, setSignIn ] = useState( initial?.kind !== 'form' ? initial?.id : undefined );
	const connect = useConnectProvider( provider );
	const close = useCallback( () => {
		if ( pendingProviderConnection.getSnapshot() !== request ) return;
		pendingProviderConnection.clear( request );
		requestAnimationFrame( () => {
			if ( ! pendingProviderConnection.getSnapshot() ) returnFocus?.focus();
		} );
	}, [ request, returnFocus ] );

	return signIn ? (
		<ProviderSignIn
			provider={ provider }
			method={ signIn }
			autoOpen={ signIn === 'chatgpt' }
			onClose={ close }
		/>
	) : (
		<ModelProviderFormDialog
			provider={ provider }
			methods={ methods }
			initialMethod={ initial?.id }
			connect={ connect }
			onSignIn={ setSignIn }
			onClose={ close }
		/>
	);
}
