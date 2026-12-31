type SequentialOptions< Args extends unknown[] > = {
	concurrent?: number;
	deduplicateKey?: ( ...args: Args ) => string | undefined;
};

/** Wraps an async function so at most `concurrent` of its calls, one by default, run at a time. */
export function sequential< Args extends unknown[], Return >(
	fn: ( ...args: Args ) => Promise< Return >,
	options?: SequentialOptions< Args >
) {
	const concurrentCount = options?.concurrent ?? 1;
	const deduplicateKey = options?.deduplicateKey;
	const locks = new Set< Promise< Return > >();
	const inFlightByKey = new Map< string, Promise< Return > >();

	return async ( ...args: Args ) => {
		const key = deduplicateKey?.( ...args );
		if ( key ) {
			const existing = inFlightByKey.get( key );
			if ( existing ) {
				return existing;
			}
		}

		// Wrap the full lifecycle (queue wait + execution) so dedup covers
		// calls arriving while this one is still waiting for a concurrent slot.
		// Note: deduped callers share the first caller's AbortSignal behavior.
		const execute = async () => {
			while ( locks.size >= concurrentCount ) {
				await Promise.allSettled( [ ...locks ] );
			}

			const fnPromise = fn( ...args );
			try {
				locks.add( fnPromise );
				return await fnPromise;
			} finally {
				locks.delete( fnPromise );
			}
		};

		const resultPromise = execute();
		if ( key ) {
			inFlightByKey.set( key, resultPromise );
			const cleanup = () => inFlightByKey.delete( key );
			resultPromise.then( cleanup, cleanup );
		}

		return resultPromise;
	};
}
