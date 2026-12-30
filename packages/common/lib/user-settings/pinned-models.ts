import { z } from 'zod';

export const pinnedModelChangeSchema = z.union( [
	z.object( { key: z.string(), pinned: z.boolean() } ),
	z.object( { order: z.array( z.string() ) } ),
] );
export type PinnedModelChange = z.infer< typeof pinnedModelChangeSchema >;

export function applyPinnedModelChange( keys: string[], change: PinnedModelChange ): string[] {
	if ( 'key' in change ) {
		if ( ! change.pinned ) return keys.filter( ( key ) => key !== change.key );
		return keys.includes( change.key ) ? keys : [ ...keys, change.key ];
	}
	// Only reorder pins still present in both the visible list and the saved list.
	const order = [ ...new Set( change.order ) ].filter( ( key ) => keys.includes( key ) );
	const reordered = new Set( order );
	let index = 0;
	return keys.map( ( key ) => ( reordered.has( key ) ? order[ index++ ] : key ) );
}
