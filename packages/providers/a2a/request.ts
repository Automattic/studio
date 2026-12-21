export interface EndpointOptions extends Pick< RequestInit, 'redirect' > {
	endpoint: string;
	headers?: HeadersInit;
	// Refresh rejected credentials without restarting an accepted turn (e.g. during polling).
	refreshHeaders?: ( signal?: AbortSignal ) => Promise< HeadersInit >;
}

export function requestHeaders( headers: HeadersInit | undefined, accept: string ) {
	const result = new Headers( headers );
	result.set( 'Accept', accept );
	return result;
}

export function createRpcRequest( endpoint: EndpointOptions, signal?: AbortSignal ) {
	let requestAuth = endpoint.headers;
	let refreshHeaders = endpoint.refreshHeaders;
	return async ( method: string, params: object, accept: string ) => {
		signal?.throwIfAborted();
		const body = JSON.stringify( { jsonrpc: '2.0', id: crypto.randomUUID(), method, params } );
		const send = () => {
			const headers = requestHeaders( requestAuth, accept );
			headers.set( 'Content-Type', 'application/json' );
			return fetch( endpoint.endpoint, {
				method: 'POST',
				headers,
				body,
				signal,
				redirect: endpoint.redirect,
			} );
		};
		let response = await send();
		if ( refreshHeaders && response.status === 401 ) {
			await response.body?.cancel();
			signal?.throwIfAborted();
			requestAuth = await refreshHeaders( signal );
			refreshHeaders = undefined;
			response = await send();
		}
		return response;
	};
}
