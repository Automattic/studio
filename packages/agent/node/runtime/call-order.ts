// The tool calls of one message start together. A model still writes them in an order it means:
// a script that makes a page file, the call that publishes that file, then a capture of the page.
// So a call waits for the calls written before it that change the site. Two shell commands keep
// running side by side, and so do two WP-CLI commands that change the site.
const SIDE_BY_SIDE = new Set( [ 'Bash', 'wp_cli' ] );

type RunningCall = { order: number; toolName: string; done: Promise< void > };

export type CallOrder = {
	run< T >(
		call: { toolName: string; changesSite: boolean },
		execute: () => Promise< T >
	): Promise< T >;
};

export function createCallOrder(): CallOrder {
	const running = new Set< RunningCall >();
	let started = 0;

	return {
		run( { toolName, changesSite }, execute ) {
			const order = started++;
			const earlier = [ ...running ]
				.filter(
					( call ) =>
						call.order < order &&
						! ( changesSite && call.toolName === toolName && SIDE_BY_SIDE.has( toolName ) )
				)
				.map( ( call ) => call.done );
			const result = earlier.length
				? Promise.all( earlier ).then( execute )
				: Promise.resolve().then( execute );
			if ( changesSite ) {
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
