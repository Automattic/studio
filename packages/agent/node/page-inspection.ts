import { openPage, pageStatus } from '@studio/agent/node/pages';
import { settlePage } from '@studio/agent/node/tools/screenshot-helpers';

// The elements named as making a page wider than its viewport, and the lines of
// any other kind of finding, so one broken section does not flood the report.
const MAX_LINES = 8;

/** What a visitor gets that is wrong with a page, at one viewport. */
export interface PageInspection {
	// The address the page ended at, after any redirect.
	url: string;
	problems: string[];
}

/**
 * Loads a Studio site's page as a visitor's browser does, at one viewport, in
 * the browser take_screenshot and inspect_design share, and states what is
 * broken on it: an error status, PHP's error output, WordPress's critical
 * error screen, images that do not load, a page wider than the screen, text
 * cut off at the screen's edge, and text too faint to read against what is
 * behind it.
 */
export async function inspectPage(
	url: string,
	viewport: { width: number; height: number }
): Promise< PageInspection > {
	const page = await openPage( { url }, { viewport, reducedMotion: true, siteCertificate: true } );
	try {
		const status = pageStatus( page );
		await settlePage( page, true );
		const found = await page.evaluate( findProblems, MAX_LINES );
		return {
			url: page.url(),
			problems: [ ...( status >= 400 ? [ `The server answers ${ status }.` ] : [] ), ...found ],
		};
	} finally {
		await page.close();
	}
}

// Runs in the page, so it is self-contained.
function findProblems( most: number ): string[] {
	const problems: string[] = [];
	const bounded = ( heading: string, lines: string[] ) => {
		if ( ! lines.length ) {
			return;
		}
		const unique = [ ...new Set( lines ) ];
		const shown = unique.slice( 0, most ).map( ( line ) => `  ${ line }` );
		if ( unique.length > most ) {
			shown.push( `  …and ${ unique.length - most } more.` );
		}
		problems.push( [ heading, ...shown ].join( '\n' ) );
	};
	const generated = /^(is-|has-|wp-container-|wp-elements-|wp-block-[a-z-]+-is-layout-)/;
	const label = ( element: Element ) => {
		const tag = element.tagName.toLowerCase();
		const named =
			tag +
			( element.id ? `#${ element.id }` : '' ) +
			[ ...element.classList ]
				.filter( ( name ) => ! generated.test( name ) )
				.slice( 0, 3 )
				.map( ( name ) => `.${ name }` )
				.join( '' );
		const text = ( element.textContent ?? '' ).replace( /\s+/g, ' ' ).trim();
		return text ? `${ named } "${ text.length > 40 ? `${ text.slice( 0, 40 ) }…` : text }"` : named;
	};

	// PHP's error output as display_errors prints it (php_error_cb() in main/main.c,
	// which WordPress turns on with WP_DEBUG in wp_debug_mode()), and WordPress's
	// critical error screen (WP_Fatal_Error_Handler::display_default_error_template()).
	const text = document.body?.innerText ?? '';
	for ( const match of text.matchAll(
		/\b(Fatal error|Parse error|Warning|Notice|Deprecated): (.{0,200}?) in (\S+) on line (\d+)/g
	) ) {
		problems.push(
			`PHP printed "${ match[ 1 ] }: ${ match[ 2 ] }" (${ match[ 3 ] }:${ match[ 4 ] }).`
		);
	}
	if ( text.includes( 'There has been a critical error on this website.' ) ) {
		problems.push( 'WordPress shows its critical error screen in place of the page.' );
	}
	for ( const src of new Set(
		[ ...document.images ]
			.filter( ( image ) => image.complete && image.naturalWidth === 0 && image.currentSrc )
			.map( ( image ) => image.currentSrc )
	) ) {
		problems.push( `The image ${ src } did not load.` );
	}

	const viewport = document.documentElement.clientWidth;
	const rtl = getComputedStyle( document.documentElement ).direction === 'rtl';
	// Whether a box below the page's root clips `element`, or it is fixed to the screen.
	const clipped = ( element: Element, ownClip: boolean ) => {
		for (
			let box: Element | null = element;
			box && box !== document.body && box !== document.documentElement;
			box = box.parentElement
		) {
			const style = getComputedStyle( box );
			if (
				style.position === 'fixed' ||
				( ( ownClip || box !== element ) &&
					style.overflowX !== 'visible' &&
					style.display !== 'inline' )
			) {
				return true;
			}
		}
		return false;
	};
	const animated = ( element: Element ) =>
		document.getAnimations().some( ( animation ) => {
			const target = ( animation.effect as KeyframeEffect | null )?.target;
			return !! target && target.contains( element );
		} );

	// A page wider than its viewport, and the outermost elements past its end edge.
	const width = document.documentElement.scrollWidth;
	const past = ( element: Element ) => {
		const rect = element.getBoundingClientRect();
		return (
			rect.width > 0 && rect.height > 0 && ( rtl ? rect.left < -1 : rect.right > viewport + 1 )
		);
	};
	const causes =
		width > window.innerWidth
			? [ ...document.body.querySelectorAll( '*' ) ].filter(
					( element ) =>
						past( element ) &&
						! ( element.parentElement && past( element.parentElement ) ) &&
						! clipped( element, false )
			  )
			: [];
	if ( width > window.innerWidth ) {
		bounded(
			`The page is ${ width }px wide in a ${ window.innerWidth }px viewport, so it scrolls sideways.`,
			causes.map( ( element ) => {
				const rect = element.getBoundingClientRect();
				return `${ label( element ) } reaches past it, x ${ Math.round( rect.left ) }–${ Math.round(
					rect.right
				) }.`;
			} )
		);
	}

	// Text a visitor sees only part of, as it runs past the screen's edge and
	// stands still there. Text wholly off the screen, as a form's honeypot
	// field, and text a box clips on purpose, as a marquee's, is not counted.
	const cutOff: string[] = [];
	const walker = document.createTreeWalker( document.body, NodeFilter.SHOW_TEXT );
	const range = document.createRange();
	for ( let node = walker.nextNode(); node; node = walker.nextNode() ) {
		const element = node.parentElement;
		if (
			! element ||
			! node.textContent?.trim() ||
			causes.some( ( cause ) => cause.contains( element ) ) ||
			element.closest( 'script, style, noscript, template, [aria-hidden="true"]' )
		) {
			continue;
		}
		range.selectNodeContents( node );
		const rects = [ ...range.getClientRects() ].filter( ( rect ) => rect.width > 0 );
		if ( ! rects.length || getComputedStyle( element ).visibility === 'hidden' ) {
			continue;
		}
		const left = Math.min( ...rects.map( ( rect ) => rect.left ) );
		const right = Math.max( ...rects.map( ( rect ) => rect.right ) );
		const visible = right > 0 && left < viewport;
		if (
			visible &&
			( left < -1 || right > viewport + 1 ) &&
			! clipped( element, true ) &&
			! animated( element )
		) {
			cutOff.push(
				`${ label( element ) }: its text runs from x ${ Math.round( left ) } to x ${ Math.round(
					right
				) }, past the ${ viewport }px screen's ${ left < -1 ? 'left' : 'right' } edge.`
			);
		}
	}
	bounded( 'Text a visitor sees cut off at the edge of the screen:', cutOff );

	// Text under a contrast ratio of 3:1 against the solid colors the browser
	// paints behind it, which WCAG 2's 1.4.3 fails at every size. Text over an
	// image or a gradient has no one color behind it and is not measured.
	const canvas = document.createElement( 'canvas' );
	canvas.width = canvas.height = 1;
	const context = canvas.getContext( '2d', { willReadFrequently: true } );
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
	const over = ( top: number[], alpha: number, bottom: number[] ) =>
		bottom.map( ( channel, i ) => ( i < 3 ? top[ i ] * alpha + channel * ( 1 - alpha ) : 1 ) );
	const luminance = ( color: number[] ) => {
		const [ r, g, b ] = color.slice( 0, 3 ).map( ( channel ) => {
			const c = channel / 255;
			return c <= 0.04045 ? c / 12.92 : ( ( c + 0.055 ) / 1.055 ) ** 2.4;
		} );
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const hex = ( color: number[] ) =>
		'#' +
		color
			.slice( 0, 3 )
			.map( ( channel ) => Math.round( channel ).toString( 16 ).padStart( 2, '0' ) )
			.join( '' );
	const opacity = ( element: Element | null ) => {
		let product = 1;
		for ( let at = element; at; at = at.parentElement ) {
			product *= parseFloat( getComputedStyle( at ).opacity );
		}
		return product;
	};
	const unmeasured = ( element: Element ) =>
		element.matches( 'img, picture, video, canvas, svg, iframe, object, embed' ) ||
		[ undefined, '::before', '::after' ].some( ( pseudo ) => {
			const style = getComputedStyle( element, pseudo );
			return pseudo
				? style.content !== 'none' &&
						parseFloat( style.opacity ) >= 0.1 &&
						( style.backgroundImage !== 'none' || rgba( style.backgroundColor )[ 3 ] > 0 )
				: style.backgroundImage !== 'none';
		} );
	const faint: string[] = [];
	const seen = new Set< Element >();
	const scrollY = window.scrollY;
	const textWalker = document.createTreeWalker( document.body, NodeFilter.SHOW_TEXT );
	for ( let node = textWalker.nextNode(); node; node = textWalker.nextNode() ) {
		const element = node.parentElement;
		if ( ! element || seen.has( element ) || ! node.textContent?.trim() ) {
			continue;
		}
		seen.add( element );
		const style = getComputedStyle( element );
		if (
			style.visibility !== 'visible' ||
			style.textShadow !== 'none' ||
			element.closest( 'script, style, noscript, template, .screen-reader-text' )
		) {
			continue;
		}
		range.selectNodeContents( node );
		const first = [ ...range.getClientRects() ].find(
			( rect ) => rect.width > 1 && rect.height > 1
		);
		if ( ! first ) {
			continue;
		}
		// The browser names what it paints only at a point inside the viewport.
		window.scrollTo( {
			top: window.scrollY + first.top + first.height / 2 - window.innerHeight / 2,
			behavior: 'instant',
		} );
		const rect = [ ...range.getClientRects() ].find( ( at ) => at.width > 1 && at.height > 1 );
		if ( ! rect ) {
			continue;
		}
		const x = Math.min( Math.max( 0, rect.left + Math.min( rect.width, 20 ) / 2 ), viewport - 1 );
		const stack = document.elementsFromPoint( x, rect.top + rect.height / 2 );
		const index = stack.indexOf( element );
		if ( index < 0 ) {
			continue;
		}
		const layers: number[][] = [];
		let measured = true;
		for ( const layer of stack.slice( index ) ) {
			if ( unmeasured( layer ) ) {
				measured = false;
				break;
			}
			const layerStyle = getComputedStyle( layer );
			const color = rgba( layerStyle.backgroundColor );
			const alpha = color[ 3 ] * parseFloat( layerStyle.opacity );
			if ( alpha > 0 ) {
				layers.push( [ ...color.slice( 0, 3 ), alpha ] );
			}
			if ( alpha >= 1 ) {
				break;
			}
		}
		if ( ! measured ) {
			continue;
		}
		const background = layers
			.reverse()
			.reduce( ( below, layer ) => over( layer, layer[ 3 ], below ), [ 255, 255, 255, 1 ] );
		const fill = style.getPropertyValue( '-webkit-text-fill-color' );
		const color = rgba( fill && rgba( fill )[ 3 ] > 0 ? fill : style.color );
		const shown = over( color, color[ 3 ] * opacity( element ), background );
		const [ light, dark ] = [ luminance( shown ), luminance( background ) ].sort(
			( a, b ) => b - a
		);
		const ratio = ( light + 0.05 ) / ( dark + 0.05 );
		if ( ratio < 3 ) {
			faint.push(
				`${ label( element ) } is ${ hex( shown ) } text on ${ hex(
					background
				) }, a contrast ratio of ${ ratio.toFixed( 1 ) }:1.`
			);
		}
	}
	window.scrollTo( { top: scrollY, behavior: 'instant' } );
	bounded(
		'Text a visitor cannot read, under the 3:1 contrast WCAG 2 asks of large text (4.5:1 of other text; success criterion 1.4.3):',
		faint
	);
	return problems;
}
