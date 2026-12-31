// The tool calls of one message start together. A model still writes them in an order it means:
// a script that makes a page file, then the call that publishes that file. So a call waits for
// the file-writing calls written before it. Two shell commands keep running side by side.
const FILE_WRITERS = new Set( [ 'Bash', 'Write', 'Edit' ] );

type RunningCall = { order: number; toolName: string; done: Promise< void > };

export type CallOrder = {
	run< T >( toolName: string, execute: () => Promise< T > ): Promise< T >;
};

export function createCallOrder(): CallOrder {
	const running = new Set< RunningCall >();
	let started = 0;

	return {
		run( toolName, execute ) {
			const order = started++;
			const earlier = [ ...running ]
				.filter(
					( call ) => call.order < order && ! ( toolName === 'Bash' && call.toolName === 'Bash' )
				)
				.map( ( call ) => call.done );
			const result = earlier.length
				? Promise.all( earlier ).then( execute )
				: Promise.resolve().then( execute );
			if ( FILE_WRITERS.has( toolName ) ) {
				const call: RunningCall = {
					order,
					toolName,
					done: result.then(
						() => undefined,
						() => undefined
					),
				};
				running.add( call );
				void call.done.then( () => running.delete( call ) );
			}
			return result;
		},
	};
}
