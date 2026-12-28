import type { Page } from 'playwright';

/**
 * How far a page scrolls sideways at its viewport width, and what sticks out, or undefined when it
 * doesn't. A capture is cropped to the viewport, so it can't show this.
 */
export async function sidewaysScroll( page: Page ): Promise< string | undefined > {
	return page.evaluate( () => {
		const root = document.documentElement;
		const width = root.clientWidth;
		const distance = root.scrollWidth - width;
		// The page scrolls as <html> says, or as <body> does when <html> leaves it alone.
		const rootOverflow = getComputedStyle( root ).overflowX;
		const overflow =
			rootOverflow === 'visible' ? getComputedStyle( document.body ).overflowX : rootOverflow;
		if ( distance <= 1 || overflow === 'hidden' || overflow === 'clip' ) {
			return undefined;
		}

		// The outermost elements past the edge, leaving out what an ancestor clips or scrolls itself.
		const elements: string[] = [];
		const visit = ( parent: Element ) => {
			for ( const element of parent.children ) {
				const style = getComputedStyle( element );
				if ( style.position === 'fixed' || style.display === 'none' ) {
					continue;
				}
				const box = element.getBoundingClientRect();
				const past = Math.round( style.direction === 'rtl' ? -box.left : box.right - width );
				if ( past > 1 && box.width > 0 && box.height > 0 ) {
					const classes = [ ...element.classList ].slice( 0, 2 ).map( ( name ) => `.${ name }` );
					const text = element.textContent?.trim().replace( /\s+/g, ' ' ).slice( 0, 30 );
					elements.push(
						`${ element.tagName.toLowerCase() }${ classes.join( '' ) }${
							text ? ` "${ text }"` : ''
						} (${ past }px past)`
					);
				} else if ( style.display === 'contents' || style.overflowX === 'visible' ) {
					visit( element );
				}
			}
		};
		visit( document.body );
		return `The page scrolls ${ distance }px sideways at ${ width }px wide.${
			elements.length ? ` Past the edge: ${ elements.slice( 0, 3 ).join( ', ' ) }.` : ''
		}`;
	} );
}
