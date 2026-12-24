/**
 * Words drawn running into other words, run in the page: each element's own text, as its lines are
 * drawn, against every other element's that is neither inside it nor around it. A line is measured
 * by the band its letters stand in (seven tenths of its size, about its middle), not the box its
 * face reserves, so tightly leaded lines that only share that room are not said; text no one sees
 * (hidden, transparent, or hidden from readers) is left out. At most six are said.
 */
export function wordsRunTogether(): string[] {
	const texts = [ ...document.body.querySelectorAll( '*' ) ].flatMap( ( element ) => {
		const own = [ ...element.childNodes ].filter(
			( node ) => node.nodeType === Node.TEXT_NODE && ( node.textContent ?? '' ).trim()
		);
		if ( ! own.length ) return [];
		if (
			! element.checkVisibility( { opacityProperty: true, visibilityProperty: true } ) ||
			element.closest( '[aria-hidden="true"]' )
		)
			return [];
		const size = parseFloat( getComputedStyle( element ).fontSize ) || 16;
		const rects = own
			.flatMap( ( node ) => {
				const range = document.createRange();
				range.selectNodeContents( node );
				return [ ...range.getClientRects() ];
			} )
			.filter( ( rect ) => rect.width > 1 && rect.height > 1 )
			.map( ( rect ) => {
				const middle = rect.top + rect.height / 2;
				const band = Math.min( rect.height, size * 0.7 ) / 2;
				return new DOMRect( rect.left, middle - band, rect.width, band * 2 );
			} );
		return rects.length
			? [
					{
						element,
						words: own
							.map( ( node ) => node.textContent!.trim() )
							.join( ' ' )
							.slice( 0, 40 ),
						rects,
					},
			  ]
			: [];
	} );
	const collisions: string[] = [];
	for ( let a = 0; a < texts.length && collisions.length < 6; a += 1 )
		for ( let b = a + 1; b < texts.length && collisions.length < 6; b += 1 ) {
			const one = texts[ a ]!;
			const other = texts[ b ]!;
			if ( one.element.contains( other.element ) || other.element.contains( one.element ) )
				continue;
			const hit = one.rects.some( ( r ) =>
				other.rects.some( ( q ) => {
					const w = Math.min( r.right, q.right ) - Math.max( r.left, q.left );
					const h = Math.min( r.bottom, q.bottom ) - Math.max( r.top, q.top );
					return (
						w > 2 && h > 2 && w * h > 0.15 * Math.min( r.width * r.height, q.width * q.height )
					);
				} )
			);
			if ( hit ) collisions.push( `“${ one.words }” runs into “${ other.words }”` );
		}
	return collisions;
}
