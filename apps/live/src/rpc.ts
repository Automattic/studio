// The backend's calls and events over a message port, between a page and the shared worker.

type Method = ( ...args: never[] ) => Promise< unknown >;
export type Api = { [ name: string ]: Method };

type Request = { id: number; method: string; args: unknown[] };
type Reply = { id: number; result?: unknown; error?: string } | { event: unknown };

interface Port {
	postMessage( message: unknown ): void;
	onmessage: ( ( event: MessageEvent ) => void ) | null;
}

// Answers a port's calls with `api`, and passes the errors it answers with to `onError`.
export function serve( api: Api, port: Port, onError?: ( error: unknown ) => void ) {
	port.onmessage = async ( { data } ) => {
		const { id, method, args } = data as Request;
		try {
			const call = api[ method ] as ( ...args: unknown[] ) => Promise< unknown >;
			port.postMessage( { id, result: await call( ...args ) } );
		} catch ( error ) {
			onError?.( error );
			port.postMessage( { id, error: error instanceof Error ? error.message : String( error ) } );
		}
	};
}

// `api` as the other end of the port serves it, and the events it sends.
export function connect< T extends Api >( port: Port, onEvent: ( event: unknown ) => void ): T {
	let lastId = 0;
	const pending = new Map<
		number,
		{ resolve( value: unknown ): void; reject( error: Error ): void }
	>();
	port.onmessage = ( { data } ) => {
		const reply = data as Reply;
		if ( 'event' in reply ) {
			onEvent( reply.event );
			return;
		}
		const call = pending.get( reply.id );
		pending.delete( reply.id );
		if ( reply.error !== undefined ) {
			call?.reject( new Error( reply.error ) );
		} else {
			call?.resolve( reply.result );
		}
	};
	return new Proxy( {} as T, {
		get: ( _, method ) =>
			// Not a promise: a promise that resolves to it would otherwise call its `then`.
			typeof method !== 'string' || method === 'then'
				? undefined
				: ( ...args: unknown[] ) =>
						new Promise( ( resolve, reject ) => {
							const id = ++lastId;
							pending.set( id, { resolve, reject } );
							port.postMessage( { id, method, args } satisfies Request );
						} ),
	} );
}
