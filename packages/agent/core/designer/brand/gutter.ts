import { decode, type Pixels } from '@studio/images';
import type { BrandTokens } from '../tokens';

const NAVIGATION_SHARE = 0.08;
const INK = 120;

/**
 * How far from the sides an opening's navigation starts and ends. A row of it has ink near both
 * edges and mostly gaps between; a picture or a rule is solid across, and says nothing of a margin.
 */
function paintedMargin( { data, width, height }: Pixels ): number | undefined {
	let left = Infinity;
	let right = Infinity;
	for ( let y = 0; y < height * NAVIGATION_SHARE; y++ ) {
		const row = y * width * 4;
		const inked: number[] = [];
		for ( let x = 0; x < width; x++ ) {
			const off = [ 0, 1, 2 ].reduce(
				( sum, channel ) => sum + Math.abs( data[ row + x * 4 + channel ] - data[ row + channel ] ),
				0
			);
			if ( off > INK ) {
				inked.push( x );
			}
		}
		const first = inked[ 0 ];
		const last = inked[ inked.length - 1 ];
		const span = last - first;
		if ( first > 0 && last < width - 1 && span > width / 2 && inked.length < span * 0.6 ) {
			left = Math.min( left, first );
			right = Math.min( right, width - 1 - last );
		}
	}
	return Math.abs( left - right ) <= Math.max( 24, width * 0.02 )
		? Math.min( left, right )
		: undefined;
}

/** The tokens with their gutter brought to the one the opening was painted with, which the page follows. */
export async function withPaintedGutter(
	tokens: BrandTokens,
	opening: Uint8Array
): Promise< BrandTokens > {
	const { spacing } = tokens;
	const unit = spacing.unit || 8;
	const margin = paintedMargin( await decode( opening ) );
	const gutter = margin && Math.max( unit, Math.round( margin / unit ) * unit );
	if ( ! gutter || Math.abs( gutter - spacing.gutter ) <= unit ) {
		return tokens;
	}
	const grid = spacing.grid && {
		...spacing.grid,
		contentWidth: spacing.canvasWidth - gutter * 2,
	};
	return { ...tokens, spacing: { ...spacing, gutter, grid } };
}
