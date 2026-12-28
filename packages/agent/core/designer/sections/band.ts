import type { Pixels } from '@studio/images';

/**
 * The band a section is painted above, on a canvas taller than the section, and where the
 * section ends over it. The painter is told the band is flat pure magenta with a straight top
 * edge; it paints it an off-shade as often (241,30,193 or 226,45,132), shaded a little from top
 * to bottom, and its top edge curved or wavy. So the band is known by the colour its own bottom
 * rows show most, where that colour is a magenta, and a pixel is the band's where it is near that
 * colour: a pink or magenta ground or part within the section is never the band, which only a
 * band running whole to the bottom edge is.
 */
type Rgb = readonly [ number, number, number ];

/** The rows at a canvas's foot the band's colour is read from, and the least band there is. */
const BAND_SAMPLE = 16;

/**
 * How far a pixel may lie from the band's colour and still be the band's, as a distance in red,
 * green and blue: past a painter's grain and the shading it gives the band from top to bottom
 * (up to 28 in the paintings it was found in), short of any ground a section stands on.
 */
const BAND_REACH = 48;

/** How far a pixel of a plain ground may lie from the ground's colour: a painter's grain, no more. */
const GROUND_REACH = 24;

/**
 * How far from a plain ground a pixel of a mark on it lies: past its grain and the soft light a
 * painter shades a ground with (a glow in a corner of a navy ground lay 25 from it), short of the
 * faintest rule a section draws (the columns' rules of Juniper Hollow's questions lay 73 from it).
 */
const MARK_REACH = 48;

/** The rows a section is cut above the band, so no pixel the band's edge softened is kept. */
const EDGE_CLEAR = 4;

/**
 * How far above where it runs whole across the canvas a band's top edge may rise, curved or
 * wavy, as a share of the canvas's height. A band that rises further is no edge: it is something
 * the painter painted up into the section, and the section cannot be told from it.
 */
const RISE_MOST = 0.12;

/**
 * Every second pixel of a row is read where how much of it is one colour is judged: a part of a
 * section narrower than that is never at its foot alone. Marks on a plain ground and parts in the
 * band are looked for in every pixel.
 */
const STEP = 2;

/**
 * Whether a colour is a magenta a painter paints the band in: its hue between a violet magenta
 * and a rose (290° to 345°), strongly saturated and bright. A pink ground, a lilac, a crimson or
 * a dark plum is not one.
 */
function bandLike( colour: Rgb ): boolean {
	const { hue, saturation, most } = hueOf( colour );
	return most >= 153 && saturation >= 0.6 && hue >= 290 && hue <= 345;
}

/**
 * Whether a colour leans toward the band's, however pale, light or violet: its hue between a
 * violet and a rose (270° to 350°), and a little saturated. A band painted paler or more violet
 * than `bandLike` tells (250,110,230, 255,130,240 or 210,0,255) is one; a cream, a teal, a lilac
 * (203,194,231) or a pale pink ground (240,207,214) is not.
 */
function bandward( colour: Rgb ): boolean {
	const { hue, saturation } = hueOf( colour );
	return saturation >= 0.15 && hue >= 270 && hue <= 350;
}

/** A colour's hue in degrees, its saturation (0 to 1, as its spread over its brightest channel) and its brightest channel. */
function hueOf( [ r, g, b ]: Rgb ): { hue: number; saturation: number; most: number } {
	const most = Math.max( r, g, b );
	const spread = most - Math.min( r, g, b );
	if ( spread === 0 ) return { hue: 0, saturation: 0, most };
	const hue =
		most === r
			? ( ( g - b ) / spread ) * 60
			: most === g
			? ( ( b - r ) / spread + 2 ) * 60
			: ( ( r - g ) / spread + 4 ) * 60;
	return { hue: hue < 0 ? hue + 360 : hue, saturation: spread / most, most };
}

/** Whether the pixel at `i` lies within `reach` of `colour`. RGB pixels. */
const near = ( data: Uint8Array, i: number, colour: Rgb, reach: number ) => {
	const r = data[ i ]! - colour[ 0 ];
	const g = data[ i + 1 ]! - colour[ 1 ];
	const b = data[ i + 2 ]! - colour[ 2 ];
	return r * r + g * g + b * b <= reach * reach;
};

/** What rows `from` to `to` show most, channel by channel. */
function rowsMedian( data: Uint8Array, width: number, from: number, to: number ): Rgb {
	const channels: [ number[], number[], number[] ] = [ [], [], [] ];
	for ( let y = from; y < to; y++ )
		for ( let x = 0; x < width; x += STEP ) {
			const i = ( y * width + x ) * 3;
			channels[ 0 ].push( data[ i ]! );
			channels[ 1 ].push( data[ i + 1 ]! );
			channels[ 2 ].push( data[ i + 2 ]! );
		}
	const middle = ( values: number[] ) =>
		values.sort( ( a, b ) => a - b )[ values.length >> 1 ] ?? 0;
	return [ middle( channels[ 0 ] ), middle( channels[ 1 ] ), middle( channels[ 2 ] ) ];
}

/** What rows `from` to `to` show most, channel by channel, and how much of them lies within `reach` of it. */
function rowsColour(
	data: Uint8Array,
	width: number,
	from: number,
	to: number,
	reach: number
): { colour: Rgb; even: number } {
	const colour = rowsMedian( data, width, from, to );
	return { colour, even: share( data, width, from, to, colour, reach ) };
}

/** How much of rows `from` to `to` lies within `reach` of `colour`. */
function share(
	data: Uint8Array,
	width: number,
	from: number,
	to: number,
	colour: Rgb,
	reach: number
): number {
	let hits = 0;
	let all = 0;
	for ( let y = from; y < to; y++ )
		for ( let x = 0; x < width; x += STEP ) {
			all++;
			if ( near( data, ( y * width + x ) * 3, colour, reach ) ) hits++;
		}
	return hits / Math.max( 1, all );
}

/**
 * The band's colour, as the canvas's bottom rows show it most: undefined where that is not a
 * magenta, so there is no band there to read. RGB pixels.
 */
function bandColour( data: Uint8Array, width: number, height: number ): Rgb | undefined {
	if ( height < BAND_SAMPLE ) return undefined;
	const colour = rowsMedian( data, width, height - BAND_SAMPLE, height );
	return bandLike( colour ) ? colour : undefined;
}

/** Whether the pixel at `i` is the band's, painted `band`. RGB pixels. */
const onBandColour = ( data: Uint8Array, i: number, band: Rgb ): boolean =>
	near( data, i, band, BAND_REACH );

/** RGB, three bytes a pixel. */
function rgb( { data, width, height }: Pixels ): Uint8Array {
	const out = new Uint8Array( width * height * 3 );
	for ( let at = 0, to = 0; at < data.length; at += 4, to += 3 ) {
		out[ to ] = data[ at ];
		out[ to + 1 ] = data[ at + 1 ];
		out[ to + 2 ] = data[ at + 2 ];
	}
	return out;
}

/** Where a section painted on a taller canvas ends, and how that was told (`sectionFoot`). */
export type SectionFoot =
	| { by: 'band'; rows: number; band: Rgb; rise: number }
	| { by: 'ground'; rows: number; ground: Rgb; content: number; padding: number };

/**
 * Where a section painted on a taller canvas ends, and how that was told:
 * - `band`: the band below it, its colour read from the canvas's bottom rows, running unbroken
 *   and whole across the canvas to its bottom edge. Where its top edge is curved or wavy, the
 *   section ends above the highest point of it, so none of the band is left in the section:
 *   `rise` is how far that is above where the band runs whole. The section ends a few rows
 *   above the band, clear of the pixels its edge softens.
 * - `ground`: no band, the canvas's bottom rows the section's own plain ground. The section ends
 *   below its last row holding a mark of anything else (`content`), after as much of its ground
 *   as it keeps above its first (`padding`).
 * Undefined where neither holds: the band rises further than an edge curves, is broken, holds a
 * part of the section painted down into it, or leaves less than `least` rows of the section; or,
 * with no band, what is painted runs off the canvas's foot, nothing is painted, or the foot is a
 * band painted paler or more violet than a band is told by.
 */
export function sectionFoot( image: Pixels, least = 160 ): SectionFoot | undefined {
	const { width, height } = image;
	const data = rgb( image );
	const band = bandColour( data, width, height );
	if ( band !== undefined ) return bandFoot( data, width, height, band, least );
	return groundFoot( data, width, height, least );
}

/** The section above a band painted `band`, as `sectionFoot` tells it. */
function bandFoot(
	data: Uint8Array,
	width: number,
	height: number,
	band: Rgb,
	least: number
): SectionFoot | undefined {
	const whole = ( y: number ) => share( data, width, y, y + 1, band, BAND_REACH ) >= 0.9;
	// The rows the band runs whole across, up from the bottom edge.
	let top = height;
	while ( top > 0 && whole( top - 1 ) ) top--;
	if ( height - top < BAND_SAMPLE ) return undefined;
	// Above them, its edge: each column's band followed up as far as it reaches. A column that
	// reaches past an edge's curve is something painted up into the section.
	const floor = Math.max( 0, top - Math.round( height * RISE_MOST ) );
	let cut = top;
	for ( let x = 0; x < width; x++ ) {
		let y = top - 1;
		while ( y >= floor && onBandColour( data, ( y * width + x ) * 3, band ) ) y--;
		if ( y < floor ) return undefined;
		cut = Math.min( cut, y + 1 );
	}
	// A band runs unbroken: a row of it just above where the section ends, nearer than an edge
	// curves, is the band crossed by something painted into it, and the section cannot be told
	// from it. A stripe of the band's colour further up is the section's own.
	for ( let y = Math.max( 0, cut - Math.round( height * RISE_MOST ) ); y < cut; y++ )
		if ( whole( y ) ) return undefined;
	// Ended above its edge's highest point, the section loses what lies below there: only its
	// ground beside the edge's dips and the band may, never a part of it (a link's underline beside
	// a wave's dip, a panel painted down into the band).
	if ( holdsPart( data, width, height, cut, top, band ) ) return undefined;
	const rows = cut - EDGE_CLEAR;
	return rows >= least ? { by: 'band', rows, band, rise: top - cut } : undefined;
}

/**
 * Whether what is cut away below `cut` holds a part of the section: in the rows beside a curved
 * or wavy edge's dips, above `top`, where the band runs whole, and in the band below it, pixels
 * far from the band, from the section's ground and from any blend of the two along the edge,
 * four or more in a row. The ground is what the section shows most just above where it is cut,
 * clear of its edge, never what the rows judged show: a part painted down into the band fills
 * them. The rows each side of `top`, where the band's edge meets it softened, are lost as a
 * straight edge's are, whatever they hold.
 */
function holdsPart(
	data: Uint8Array,
	width: number,
	height: number,
	cut: number,
	top: number,
	band: Rgb
): boolean {
	const ground = rowsMedian(
		data,
		width,
		Math.max( 0, cut - BAND_SAMPLE ),
		Math.max( 1, cut - EDGE_CLEAR )
	);
	for ( let y = cut; y < height; y++ ) {
		if ( y >= top - EDGE_CLEAR && y < top + EDGE_CLEAR ) continue;
		let part = 0;
		for ( let x = 0; x < width; x++ ) {
			const i = ( y * width + x ) * 3;
			if (
				near( data, i, band, BAND_REACH ) ||
				near( data, i, ground, BAND_REACH ) ||
				blendOf( data, i, ground, band )
			)
				continue;
			if ( ++part >= 4 ) return true;
		}
	}
	return false;
}

/** Whether the pixel at `i` is a blend of `ground` and `band`, as an edge between them softens: near the line between them. */
function blendOf( data: Uint8Array, i: number, ground: Rgb, band: Rgb ): boolean {
	const toward = [
		band[ 0 ] - ground[ 0 ],
		band[ 1 ] - ground[ 1 ],
		band[ 2 ] - ground[ 2 ],
	] as const;
	const length = toward[ 0 ] ** 2 + toward[ 1 ] ** 2 + toward[ 2 ] ** 2;
	const off = [
		data[ i ]! - ground[ 0 ],
		data[ i + 1 ]! - ground[ 1 ],
		data[ i + 2 ]! - ground[ 2 ],
	] as const;
	const along = Math.max(
		0,
		Math.min(
			1,
			length === 0
				? 0
				: ( off[ 0 ] * toward[ 0 ] + off[ 1 ] * toward[ 1 ] + off[ 2 ] * toward[ 2 ] ) / length
		)
	);
	return (
		Math.hypot(
			off[ 0 ] - along * toward[ 0 ],
			off[ 1 ] - along * toward[ 1 ],
			off[ 2 ] - along * toward[ 2 ]
		) <= GROUND_REACH
	);
}

/** The section on a canvas with no band, painted on its own plain ground to its foot, as `sectionFoot` tells it. */
function groundFoot(
	data: Uint8Array,
	width: number,
	height: number,
	least: number
): SectionFoot | undefined {
	if ( height < BAND_SAMPLE ) return undefined;
	const { colour: ground, even } = rowsColour(
		data,
		width,
		height - BAND_SAMPLE,
		height,
		GROUND_REACH
	);
	// A magenta foot that is no clear band is never a ground; nor is a foot that is not plain,
	// where what is painted runs off the canvas.
	if ( bandLike( ground ) || even < 0.95 ) return undefined;
	// A row of it is open where nearly all of it is its ground, as its spacing is seen; and plain
	// where it is open and holds no mark besides (a dot, a chevron, a thin rule), so where its
	// parts end is read to the smallest of them and none is cut away.
	const open = ( y: number ) => share( data, width, y, y + 1, ground, GROUND_REACH ) >= 0.99;
	const plain = ( y: number ) => open( y ) && ! marked( data, width, height, y, ground );
	let content = height;
	while ( content > 0 && plain( content - 1 ) ) content--;
	// Nothing painted but its ground is no section; a part in its foot's rows runs off the canvas.
	if ( content === 0 || content > height - BAND_SAMPLE ) return undefined;
	// The ground it keeps above its first content: the open rows from the first of them down (a
	// cord or a rule running down through them, as a hanging lantern's, takes none of it), past
	// whatever stands above them on another colour (a band of another colour at its top).
	let first = 0;
	while ( first < content && ! open( first ) ) first++;
	// A foot leaning toward the band's colour that the section shows nowhere above its parts is a
	// band painted paler or more violet than a band is told by, not the section's ground: cut on it,
	// the crests of its edge would be left in the section, and a straight edge's softened row.
	if ( first === content && bandward( ground ) ) return undefined;
	let after = first;
	while ( after < content && open( after ) ) after++;
	const padding = first < content ? after - first : 0;
	const rows = Math.min( height, content + padding );
	return rows >= least ? { by: 'ground', rows, ground, content, padding } : undefined;
}

/**
 * Whether row `y` holds a mark on a plain `ground`, however small: a pixel of it standing clearly
 * off the ground (`MARK_REACH`), where it or a pixel beside it has two more such pixels around
 * it. A dot of three pixels, a line one pixel thin to its ends and any part are each a mark; a
 * lone pixel of grain or dust, or two, is none. Every pixel is read.
 */
function marked(
	data: Uint8Array,
	width: number,
	height: number,
	y: number,
	ground: Rgb
): boolean {
	const off = ( x: number, row: number ) =>
		x >= 0 &&
		x < width &&
		row >= 0 &&
		row < height &&
		! near( data, ( row * width + x ) * 3, ground, MARK_REACH );
	const around = ( x: number, row: number ) => {
		let count = 0;
		for ( let dy = -1; dy <= 1; dy++ )
			for ( let dx = -1; dx <= 1; dx++ )
				if ( ( dx !== 0 || dy !== 0 ) && off( x + dx, row + dy ) ) count++;
		return count;
	};
	const held = ( x: number, row: number ) => off( x, row ) && around( x, row ) >= 2;
	for ( let x = 0; x < width; x++ ) {
		if ( ! off( x, y ) ) continue;
		if ( held( x, y ) ) return true;
		for ( let dy = -1; dy <= 1; dy++ )
			for ( let dx = -1; dx <= 1; dx++ )
				if ( ( dx !== 0 || dy !== 0 ) && held( x + dx, y + dy ) ) return true;
	}
	return false;
}
