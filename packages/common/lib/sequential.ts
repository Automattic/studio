type SequentialOptions< Args extends unknown[] > = {
	deduplicateKey?: ( ...args: Args ) => string | undefined;
};

/** Wraps an async function so its calls run one at a time, in order. */
export function sequential< Args extends unknown[], Return >(
	fn: ( ...args: Args ) => Promise< Return >,
	options?: SequentialOptions< Args >
) {
	const deduplicateKey = options?.deduplicateKey;
	const inFlightByKey = new Map< string, Promise< Return > >();
	let previousCall: Promise< unknown > = Promise.resolve();

	return async ( ...args: Args ) => {
		const key = deduplicateKey?.( ...args );
		if ( key ) {
			const existing = inFlightByKey.get( key );
			if ( existing ) {
				return existing;
			}
		}

		// Deduplication covers calls that arrive while this one still waits its turn.
		// Note: deduped callers share the first caller's AbortSignal behavior.
		const resultPromise = previousCall.then( () => fn( ...args ) );
		previousCall = resultPromise.catch( () => {} );
		if ( key ) {
			inFlightByKey.set( key, resultPromise );
			const cleanup = () => inFlightByKey.delete( key );
			resultPromise.then( cleanup, cleanup );
		}

		return resultPromise;
	};
}
