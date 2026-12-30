// Calls to the service the app is served with: tickets, chats, images and settings. It knows the
// user by its session cookie, which the browser sends with these same-origin requests.

export class ServiceError extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly code?: string,
		readonly details: Record< string, unknown > = {}
	) {
		super( message );
	}
}

export async function service< T = void >(
	method: string,
	path: string,
	body?: unknown
): Promise< T > {
	const bytes = body instanceof Uint8Array;
	const response = await fetch( path, {
		method,
		headers:
			body === undefined
				? undefined
				: { 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' },
		body: body === undefined || bytes ? ( body as BodyInit | undefined ) : JSON.stringify( body ),
	} );
	if ( ! response.ok ) {
		const { error, code, ...details } = await response
			.json()
			.catch( () => ( {} ) as { error?: string; code?: string } );
		throw new ServiceError(
			response.status,
			error ?? `The request failed (${ response.status }).`,
			code,
			details
		);
	}
	if ( response.status === 204 || method === 'HEAD' ) {
		return undefined as T;
	}
	return response.headers.get( 'content-type' )?.includes( 'json' )
		? ( response.json() as Promise< T > )
		: ( new Uint8Array( await response.arrayBuffer() ) as T );
}

interface Ticket {
	ticket: string;
	expiresAt: number;
	edgeUrl: string;
}

let ticket: Promise< Ticket > | undefined;

// A short pass for the edge Worker (the SSH relay, uploads, the hosted browser), asked again
// once it nears its end.
export async function edgeTicket(): Promise< Ticket > {
	const current = await ticket?.catch( () => undefined );
	if ( current && current.expiresAt - Date.now() > 60_000 ) {
		return current;
	}
	ticket = service< Ticket >( 'POST', '/api/ticket' );
	return ticket;
}
