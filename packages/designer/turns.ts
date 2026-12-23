const AT_ONCE = 3;

/** Runs a job per item, a few at a time, and keeps their results in the items' order. */
export async function inTurn< Item, Result >(
	items: readonly Item[],
	run: ( item: Item, index: number ) => Promise< Result >
): Promise< Result[] > {
	const results: Result[] = [];
	const queue = items.entries();
	await Promise.all(
		Array.from( { length: AT_ONCE }, async () => {
			for ( const [ index, item ] of queue ) {
				results[ index ] = await run( item, index );
			}
		} )
	);
	return results;
}
