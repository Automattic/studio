export function deferred< T >() {
	let resolve!: ( value: T ) => void;
	let reject!: ( reason: Error ) => void;
	const promise = new Promise< T >( ( onResolve, onReject ) => {
		resolve = onResolve;
		reject = onReject;
	} );
	return { promise, resolve, reject };
}
