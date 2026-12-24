import { contrast, isLight } from '../colour';
import type { BrandTokens } from '../tokens';

export type Ground = { slug: string; name: string; hex: string; ink: string; role: string };

const same = ( one: string, other: string ) => one.toLowerCase() === other.toLowerCase();

/** The colours by the job each has: grounds with the ink that reads on them, and marks, which are never a ground. */
export function coloursByJob( { color }: BrandTokens ) {
	const inkOn = ( hex: string, ink?: string ) =>
		[ ink, color.foreground, color.background ].find(
			( each ) => each && ! same( each, hex ) && contrast( hex, each ) >= 4.5
		) ?? ( isLight( hex ) ? '#000000' : '#ffffff' );
	const isGround = ( { hex, ground, role }: BrandTokens[ 'color' ][ 'palette' ][ number ] ) =>
		same( hex, color.background ) ||
		( ground ? ground !== 'never' : /ground|surface/iu.test( role ) );
	const all = color.palette.map( ( entry ) => ( {
		...entry,
		ink: inkOn( entry.hex, entry.ink ),
		isGround: isGround( entry ),
	} ) );
	const grounds: Ground[] = all
		.filter( ( entry ) => entry.isGround )
		.sort(
			( a, b ) =>
				Number( same( b.hex, color.background ) ) - Number( same( a.hex, color.background ) )
		);
	const page = grounds[ 0 ];
	const others = grounds.slice( 1 );
	const contrastGround =
		others.find( ( { role } ) => /contrast/iu.test( role ) ) ??
		[ ...others ].sort(
			( a, b ) => contrast( page.hex, b.hex ) - contrast( page.hex, a.hex )
		)[ 0 ] ??
		( {
			slug: 'text',
			name: 'Ink',
			hex: color.foreground,
			ink: color.background,
			role: 'contrast ground',
		} satisfies Ground );
	return {
		page,
		grounds,
		contrastGround,
		/** A ground that is neither of the two above, when there is one. */
		apart: others.find( ( { hex } ) => ! same( hex, contrastGround.hex ) ) ?? contrastGround,
		marks: all.filter( ( entry ) => ! entry.isGround ),
	};
}
