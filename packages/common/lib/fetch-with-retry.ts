const MAX_ATTEMPTS = 3;
const RESPONSE_TIMEOUT_MS = 5_000;
// Preserve the original response timeout on the first attempt, but bound the extra
// time spent both waiting to retry and waiting for retry responses to start.
const RETRY_BUDGET_MS = 3_000;
const INITIAL_DELAY_MS = 200;

type FetchResponse = {
	status: number;
	headers: { get( name: string ): string | null };
	body: { cancel(): Promise< void > } | null;
};

function isTransientStatus( status: number ): boolean {
	return ( status >= 500 && status < 600 ) || status === 408 || status === 429;
}

function isConnectionError( error: unknown ): boolean {
	if ( error instanceof TypeError ) {
		return true;
	}
	const code = ( error as { code?: unknown } | undefined )?.code;
	return (
		typeof code === 'string' &&
		/^(?:UND_ERR_.+|ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH)$/.test(
			code
		)
	);
}

function retryAfterMs( response?: FetchResponse ): number {
	if ( response?.status !== 429 && response?.status !== 503 ) {
		return 0;
	}
	const value = response.headers.get( 'retry-after' )?.trim();
	if ( ! value ) {
		return 0;
	}
	return /^\d+$/.test( value )
		? Number( value ) * 1_000
		: Math.max( 0, Date.parse( value ) - Date.now() ) || 0;
}

function wait( delay: number, signal?: AbortSignal ): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		signal?.throwIfAborted();
		const abort = () => {
			clearTimeout( timer );
			reject( signal?.reason );
		};
		const timer = setTimeout( () => {
			signal?.removeEventListener( 'abort', abort );
			resolve();
		}, delay );
		signal?.addEventListener( 'abort', abort, { once: true } );
	} );
}

/** Retries only the fetch up to response headers; the caller owns the final response body. */
export async function fetchWithRetry< T extends FetchResponse >(
	// What is being fetched, for the retry log, e.g. `GET https://…`.
	label: string,
	request: ( signal: AbortSignal ) => Promise< T >,
	signal?: AbortSignal
): Promise< T > {
	let retryDeadline: number | undefined;
	let timeoutMs = RESPONSE_TIMEOUT_MS;
	for ( let attempt = 1; ; attempt++ ) {
		signal?.throwIfAborted();
		const controller = new AbortController();
		const timer = setTimeout( () => {
			controller.abort( new DOMException( 'No response from server', 'TimeoutError' ) );
		}, timeoutMs );
		let response: T | undefined;
		let failure: unknown;
		try {
			response = await request(
				signal ? AbortSignal.any( [ signal, controller.signal ] ) : controller.signal
			);
		} catch ( error ) {
			signal?.throwIfAborted();
			const timedOut = controller.signal.aborted && error === controller.signal.reason;
			if ( ! timedOut && ! isConnectionError( error ) ) {
				throw error;
			}
			failure = error;
		} finally {
			clearTimeout( timer );
		}
		if ( signal?.aborted ) {
			void response?.body?.cancel().catch( () => {} );
			signal.throwIfAborted();
		}
		if ( response && ! isTransientStatus( response.status ) ) {
			return response;
		}

		retryDeadline ??= performance.now() + RETRY_BUDGET_MS;
		const delay = Math.max(
			retryAfterMs( response ),
			Math.ceil( INITIAL_DELAY_MS * 2 ** ( attempt - 1 ) * ( 0.5 + Math.random() * 0.5 ) )
		);
		if ( attempt < MAX_ATTEMPTS && delay < retryDeadline - performance.now() ) {
			void response?.body?.cancel().catch( () => {} );
			const reason = response ? `HTTP ${ response.status }` : ( failure as Error )?.message;
			console.warn(
				`Retrying ${ label } (attempt ${
					attempt + 1
				}/${ MAX_ATTEMPTS }) in ${ delay } ms after ${ reason }`
			);
			await wait( delay, signal );
			timeoutMs = Math.floor( retryDeadline - performance.now() );
			if ( timeoutMs > 0 ) {
				continue;
			}
		}

		if ( response ) {
			return response;
		}
		throw failure;
	}
}
