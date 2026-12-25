import type { Page } from 'playwright';

/** The most matches of one selector described; the count says how many more there are. */
export const MAX_MATCHES = 5;
const MAX_TEXT = 120;
const MAX_HTML = 600;

/**
 * What a visitor's browser shows of the elements CSS selectors match: each
 * match's text, link, box, the styles it renders with, and its text's
 * contrast with the color behind it, as WCAG 2.2 computes contrast
 * (https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio). `html` adds the start of
 * each match's markup as the page has it, its scripts run.
 */
export async function queryElements(
	page: Pick< Page, 'evaluate' >,
	selectors: string[],
	{ html = false }: { html?: boolean } = {}
): Promise< string[] > {
	return page.evaluate(
		( { selectors, html, most, maxText, maxHtml } ) => {
			const canvas = document.createElement( 'canvas' );
			canvas.width = canvas.height = 1;
			const context = canvas.getContext( '2d', { willReadFrequently: true } );
			// Any CSS color, as color-mix() and oklch() compute, read as sRGB by a canvas.
			const rgba = ( color: string ) => {
				if ( ! context ) {
					return [ 0, 0, 0, 0 ];
				}
				context.clearRect( 0, 0, 1, 1 );
				context.fillStyle = color;
				context.fillRect( 0, 0, 1, 1 );
				const [ r, g, b, a ] = context.getImageData( 0, 0, 1, 1 ).data;
				return [ r, g, b, a / 255 ];
			};
			const over = ( top: number[], bottom: number[] ) =>
				bottom.map( ( channel, i ) =>
					i < 3 ? top[ i ] * top[ 3 ] + channel * ( 1 - top[ 3 ] ) : 1
				);
			const hex = ( color: number[] ) =>
				'#' +
				color
					.slice( 0, 3 )
					.map( ( channel ) => Math.round( channel ).toString( 16 ).padStart( 2, '0' ) )
					.join( '' );
			const luminance = ( color: number[] ) => {
				const [ r, g, b ] = color.slice( 0, 3 ).map( ( channel ) => {
					const c = channel / 255;
					return c <= 0.04045 ? c / 12.92 : ( ( c + 0.055 ) / 1.055 ) ** 2.4;
				} );
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			// The color painted behind an element: its own background and its
			// ancestors', down to the white canvas, or the element that paints an
			// image or gradient there, which a color alone does not state.
			const behind = ( element: Element ) => {
				const layers: number[][] = [];
				for ( let node: Element | null = element; node; node = node.parentElement ) {
					const style = getComputedStyle( node );
					if ( style.backgroundImage !== 'none' ) {
						return { image: node };
					}
					const color = rgba( style.backgroundColor );
					if ( color[ 3 ] > 0 ) {
						layers.push( color );
					}
					if ( color[ 3 ] === 1 ) {
						break;
					}
				}
				return {
					color: layers.reduceRight(
						( below, layer ) => over( layer, below ),
						[ 255, 255, 255, 1 ]
					),
				};
			};
			const generated = /^(wp-container-|wp-elements-|wp-block-[a-z-]+-is-layout-)/;
			const name = ( element: Element ) =>
				element.tagName.toLowerCase() +
				( element.id ? `#${ element.id }` : '' ) +
				[ ...element.classList ]
					.filter( ( item ) => ! generated.test( item ) )
					.slice( 0, 4 )
					.map( ( item ) => `.${ item }` )
					.join( '' );
			const clip = ( text: string, max: number ) =>
				text.length > max ? `${ text.slice( 0, max ) }…` : text;
			const px = ( value: number ) => Math.round( value );
			const describe = ( element: Element ) => {
				const style = getComputedStyle( element );
				const box = element.getBoundingClientRect();
				const text = clip(
					( ( element as HTMLElement ).innerText ?? element.textContent ?? '' )
						.replace( /\s+/g, ' ' )
						.trim(),
					maxText
				);
				const shown =
					style.display === 'none'
						? 'not shown (display: none)'
						: style.visibility !== 'visible'
						? `not shown (visibility: ${ style.visibility })`
						: Number( style.opacity ) === 0
						? 'not shown (opacity: 0)'
						: box.width === 0 || box.height === 0
						? `not shown (${ px( box.width ) }×${ px( box.height ) })`
						: `at x ${ px( box.left + scrollX ) } y ${ px( box.top + scrollY ) }, ${ px(
								box.width
						  ) }×${ px( box.height ) }`;
				const facts = [ `${ name( element ) }${ text ? ` "${ text }"` : '' }: ${ shown }` ];
				const link = element.closest( 'a[href]' ) as HTMLAnchorElement | null;
				const attributes = [
					link ? `href ${ link.getAttribute( 'href' ) }` : '',
					element instanceof HTMLImageElement
						? `src ${ element.currentSrc || element.src }, alt "${ element.alt }"${
								element.complete && element.naturalWidth === 0 ? ', not loaded' : ''
						  }`
						: '',
					element instanceof HTMLInputElement ||
					element instanceof HTMLSelectElement ||
					element instanceof HTMLTextAreaElement
						? `name ${ element.name || '(none)' }${
								element instanceof HTMLInputElement ? `, type ${ element.type }` : ''
						  }`
						: '',
				].filter( Boolean );
				if ( attributes.length ) {
					facts.push( attributes.join( '; ' ) );
				}
				if ( style.display !== 'none' ) {
					const color = rgba( style.color );
					const back = behind( element );
					let colors = `color ${ hex( color ) }`;
					if ( back.color ) {
						const text = over( color, back.color );
						const [ light, dark ] = [ luminance( text ), luminance( back.color ) ].sort(
							( a, b ) => b - a
						);
						colors += ` on ${ hex( back.color ) } (${ (
							( light + 0.05 ) /
							( dark + 0.05 )
						).toFixed( 2 ) }:1)`;
					} else if ( back.image ) {
						colors += ` over the background image of ${ name( back.image ) }`;
					}
					const family = style.fontFamily.split( ',' )[ 0 ].replace( /["']/g, '' ).trim();
					facts.push(
						`${ colors }; font ${ style.fontSize }/${ style.lineHeight } ${ family } ${ style.fontWeight }`
					);
					facts.push(
						[
							`display ${ style.display }`,
							style.position !== 'static' ? `position ${ style.position }` : '',
							style.margin !== '0px' ? `margin ${ style.margin }` : '',
							style.padding !== '0px' ? `padding ${ style.padding }` : '',
							/flex|grid/.test( style.display ) && style.gap !== 'normal'
								? `gap ${ style.gap }`
								: '',
							style.textAlign !== 'start' ? `text-align ${ style.textAlign }` : '',
						]
							.filter( Boolean )
							.join( ', ' )
					);
				}
				if ( html ) {
					facts.push( clip( element.outerHTML.replace( /\s+/g, ' ' ), maxHtml ) );
				}
				return facts;
			};
			return selectors.flatMap( ( selector ) => {
				let matches: Element[];
				try {
					matches = [ ...document.querySelectorAll( selector ) ];
				} catch {
					return [ `${ selector }: not a CSS selector the browser takes` ];
				}
				if ( ! matches.length ) {
					return [ `${ selector }: no element matches` ];
				}
				const more = matches.length > most ? `, the first ${ most } shown` : '';
				return [
					`${ selector }: ${ matches.length } match${ matches.length === 1 ? '' : 'es' }${ more }`,
					...matches.slice( 0, most ).flatMap( ( element ) => {
						const [ first, ...rest ] = describe( element );
						return [ `  - ${ first }`, ...rest.map( ( line ) => `    ${ line }` ) ];
					} ),
				];
			} );
		},
		{ selectors, html, most: MAX_MATCHES, maxText: MAX_TEXT, maxHtml: MAX_HTML }
	);
}
