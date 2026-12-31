// The tool calls of one message start together. A model still writes them in an order it means:
// a script that makes a page file, the call that publishes that file, then a capture of the page.
// So a call waits for the calls written before it that change the site. Two shell commands keep
// running side by side, and so do two WP-CLI commands that change the site, unless one of them is
// `inOrder`: a plugin install, which the command after it may need.
const SIDE_BY_SIDE = new Set( [ 'Bash', 'wp_cli' ] );

type RunningCall = { order: number; toolName: string; inOrder: boolean; done: Promise< void > };

export type CallOrder = {
	run< T >(
		call: { toolName: string; changesSite: boolean; inOrder?: boolean },
		execute: () => Promise< T >
	): Promise< T >;
};

export function createCallOrder(): CallOrder {
	const running = new Set< RunningCall >();
	let started = 0;

	return {
		run( { toolName, changesSite, inOrder = false }, execute ) {
			const order = started++;
			const sideBySide = ( call: RunningCall ) =>
				changesSite &&
				! inOrder &&
				! call.inOrder &&
				call.toolName === toolName &&
				SIDE_BY_SIDE.has( toolName );
			const earlier = [ ...running ]
				.filter( ( call ) => call.order < order && ! sideBySide( call ) )
				.map( ( call ) => call.done );
			const result = earlier.length
				? Promise.all( earlier ).then( execute )
				: Promise.resolve().then( execute );
			if ( changesSite ) {
				const call: RunningCall = {
					order,
					toolName,
					inOrder,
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
