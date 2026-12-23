import * as pixels from '../pixels';
import { cardOf } from './board';
import { BOARD_GROUND } from './panel-prompts';

const FRAME = { width: 1200, height: 900 };
const GAP = 12;
const OPENING = { width: 882, height: 588 };
const SIDE = { width: 282, height: 188 };
const BELOW = { width: 285, height: 190 };
const TOP = Math.round( ( FRAME.height - OPENING.height - BELOW.height - GAP ) / 2 );
// The cards of the board shown beside the opening: its colours, type and logo; and below it: its
// pictures, devices, places and icons.
const BESIDE = [ 0, 1, 4 ];
const UNDER = [ 3, 5, 6, 7 ];

/** An opening with the brand it was painted from around it, for the person choosing. */
export async function drawOption( opening: Uint8Array, board: Uint8Array ): Promise< Uint8Array > {
	const frame = pixels.blank( FRAME.width, FRAME.height, BOARD_GROUND );
	const cards = await pixels.decode( board );
	const place = (
		picture: pixels.Pixels,
		{ width, height }: { width: number; height: number },
		left: number,
		top: number
	) => pixels.paste( frame, pixels.resize( picture, width, height ), left, top );
	place( await pixels.decode( opening ), OPENING, GAP, TOP );
	BESIDE.forEach( ( card, row ) =>
		place( cardOf( cards, card ), SIDE, OPENING.width + GAP * 2, TOP + row * ( SIDE.height + GAP ) )
	);
	UNDER.forEach( ( card, column ) =>
		place(
			cardOf( cards, card ),
			BELOW,
			GAP + column * ( BELOW.width + GAP ),
			TOP + OPENING.height + GAP
		)
	);
	return pixels.jpeg( frame );
}
