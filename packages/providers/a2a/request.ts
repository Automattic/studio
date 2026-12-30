export type AgentFetch = (
	url: string | URL,
	init: Pick< RequestInit, 'method' | 'headers' | 'signal' | 'redirect' > & { body?: string }
) => Promise< Response >;

export interface EndpointOptions extends Pick< RequestInit, 'redirect' > {
	endpoint: string;
	fetch?: AgentFetch;
	headers?: HeadersInit;
	// Refresh rejected credentials without restarting an accepted turn (e.g. during polling).
	refreshHeaders?: ( signal?: AbortSignal ) => Promise< HeadersInit >;
	// Whether the agent's card declares streaming. Without a card, the agent is taken to stream.
	streaming?: boolean;
}

export function requestHeaders( headers: HeadersInit | undefined, accept: string ) {
	const result = new Headers( headers );
	result.set( 'Accept', accept );
	return result;
}

// Sends JSON-RPC requests with `protocolHeaders`, renewing rejected credentials once.
export function createRpcRequest(
	endpoint: EndpointOptions,
	protocolHeaders: Record< string, string > = {}
) {
	let requestAuth = endpoint.headers;
	let refreshHeaders = endpoint.refreshHeaders;
	let credentialsRejected = false;
	const request = async (
		method: string,
		params: object,
		accept: string,
		signal?: AbortSignal
	) => {
		const body = JSON.stringify( { jsonrpc: '2.0', id: crypto.randomUUID(), method, params } );
		const send = async () => {
			credentialsRejected = false;
			const headers = requestHeaders( requestAuth, accept );
			headers.set( 'Content-Type', 'application/json' );
			for ( const [ name, value ] of Object.entries( protocolHeaders ) ) {
				headers.set( name, value );
			}
			const response = await ( endpoint.fetch ?? fetch )( endpoint.endpoint, {
				method: 'POST',
				headers,
				body,
				signal,
				redirect: endpoint.redirect,
			} );
			credentialsRejected = response.status === 401 || response.status === 403;
			return response;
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
	// Whether the last request ended with the agent refusing the credentials.
	return { request, credentialsRejected: () => credentialsRejected };
}
