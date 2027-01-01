import { parseFragment, serialize, serializeOuter, type DefaultTreeAdapterTypes } from 'parse5';
import postcss from 'postcss';

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

/** A block as `wp.blocks.createBlock` takes it. */
export interface BlockSpec {
	name: string;
	attributes: Record< string, unknown >;
	innerBlocks: BlockSpec[];
}

/** A paragraph holding a run of inline markup the page had loose among blocks: it draws no box of its own. */
const RUN = 'html-run';

const GROUPS = new Set( [
	'div',
	'section',
	'header',
	'footer',
	'main',
	'article',
	'aside',
	'nav',
	'address',
	'blockquote',
	'dl',
	'dt',
	'dd',
	'form',
	'fieldset',
	'hgroup',
	'menu',
	'search',
] );
const BLOCKS = new Set( [
	...GROUPS,
	'ul',
	'ol',
	'figure',
	'details',
	'p',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'hr',
	'table',
	'pre',
] );

const isElement = ( node: Node ): node is Element => 'tagName' in node;
const attr = ( element: Element, name: string ) =>
	element.attrs.find( ( each ) => each.name === name )?.value;
const elementsOf = ( node: Element ) => node.childNodes.filter( isElement );
const blank = ( node: Node ) =>
	node.nodeName === '#text' && ! ( node as DefaultTreeAdapterTypes.TextNode ).value.trim();
const hasText = ( node: Node ): boolean =>
	isElement( node )
		? node.childNodes.some( hasText )
		: node.nodeName === '#text' && ! blank( node );
const holdsBlocks = ( element: Element ): boolean =>
	elementsOf( element ).some( ( child ) => BLOCKS.has( child.tagName ) || holdsBlocks( child ) );
const inline = ( node: Node ) =>
	! isElement( node ) || ( ! BLOCKS.has( node.tagName ) && ! holdsBlocks( node ) );
/** An element's classes, with its role carried as one: blocks drop the attribute a stylesheet may read. */
const classOf = ( element: Element ) =>
	[
		attr( element, 'class' ) ?? '',
		attr( element, 'role' ) ? `has-role-${ attr( element, 'role' ) }` : '',
	]
		.join( ' ' )
		.trim() || undefined;
/** Rich text drops an element with no text in it, such as a bar of a menu icon: each holds a word joiner. */
const words = ( html: string ) =>
	html
		.replace( /\s+/gu, ' ' )
		.replace(
			/<(span|i|b|em)\b((?:(?! class=)[^>])*)(?: class="([^"]*)")?([^>]*)>\s*<\/\1>/gu,
			( _, tag, before, names = '', after ) =>
				`<${ tag }${ before } class="${ `${ names } html-mark`.trim() }"${ after }>\u2060</${ tag }>`
		)
		.trim();
/** What a summary holds, with its classes and, for one of only icons, its label: the block keeps neither attribute. */
function summaryOf( summary: Element ): string {
	const names = classOf( summary );
	const label = attr( summary, 'aria-label' )?.replace( /&/gu, '&amp;' ).replace( /</gu, '&lt;' );
	const content = words( serialize( summary ) );
	return (
		( names ? `<span class="${ names }">${ content }</span>` : content ) +
		( label && ! hasText( summary ) ? `<b class="screen-reader-text">${ label }</b>` : '' )
	);
}
const empty = ( element: Element ) =>
	! [ 'img', 'input', 'textarea', 'select', 'iframe', 'video' ].includes( element.tagName ) &&
	element.childNodes.every( blank );

/** The nodes with nothing in them that runs: no scripts, event handlers or script addresses. */
function withoutScripts( nodes: Node[] ): Node[] {
	const kept = nodes.filter( ( node ) => ! isElement( node ) || node.tagName !== 'script' );
	for ( const element of kept.filter( isElement ) ) {
		element.attrs = element.attrs.filter(
			( { name, value } ) =>
				! /^on/iu.test( name ) && ! /^javascript:/iu.test( value.replace( /[\s\p{Cc}]/gu, '' ) )
		);
		element.childNodes = withoutScripts( element.childNodes ) as typeof element.childNodes;
	}
	return kept;
}

/** The rules the blocks made here need to draw as the elements they replace. */
export function adapterCss( scope = 'body' ): string {
	return `${ scope } .${ RUN } { display: contents; }
${ scope } .html-mark { line-height: 0; }
${ scope } .is-ink { background-color: currentColor; object-position: -9999px 0; }
${ scope } .wp-block-details > summary { list-style: none; }
${ scope } .wp-block-details > summary::-webkit-details-marker { display: none; }
`;
}

/**
 * Selectors widened to what the blocks made here carry instead: a `role` attribute's class, a class
 * that no longer comes first, and the image an inline SVG becomes.
 */
export function blockSelectors( css: string ): string {
	const root = postcss.parse( css );
	root.walkRules( ( rule ) => {
		rule.selector = rule.selector
			.replace( /\[role="([\w-]+)"\]/gu, ':is([role="$1"], .has-role-$1)' )
			.replace( /\[class\^=(["'])([\w-]+)\1\]/gu, ':is([class^="$2"], [class*=" $2"])' )
			.replace( /(?<![\w.#-])svg(?![\w-])/gu, ':is(svg, :where(.is-icon))' );
	} );
	return root.toString();
}

function customProperties( root: postcss.Root ) {
	const properties = new Map< string, string >();
	root.walkDecls( /^--/u, ( decl ) => {
		if ( ! properties.has( decl.prop ) ) {
			properties.set( decl.prop, decl.value );
		}
	} );
	const resolve = ( value: string, depth = 0 ): string =>
		depth > 8
			? value
			: value.replace( /var\((--[\w-]+)(?:,\s*([^)]+))?\)/gu, ( _, name: string, other?: string ) =>
					resolve( properties.get( name ) ?? other ?? '', depth + 1 )
			  );
	return resolve;
}

const PAINT =
	/^(fill|fill-opacity|fill-rule|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|stroke-dashoffset|stroke-opacity|stop-color|stop-opacity|opacity|paint-order|vector-effect)$/u;
const classesOf = ( element: Element ) =>
	( attr( element, 'class' ) ?? '' ).split( /\s+/u ).filter( Boolean );

type IconStyles = ReturnType< typeof iconStyles >;

function iconStyles( root: postcss.Root ) {
	const byClass = new Map< string, postcss.Rule[] >();
	const paints: { selectors: string[]; paint: postcss.Declaration[] }[] = [];
	root.walkRules( ( rule ) => {
		if ( rule.parent?.type === 'atrule' ) {
			return;
		}
		const selectors = rule.selectors;
		for ( const selector of selectors ) {
			const name = /\.([\w-]*)$/u.exec( selector.trim() )?.[ 1 ];
			if ( name !== undefined ) {
				const rules = byClass.get( name ) ?? [];
				rules.push( rule );
				byClass.set( name, rules );
			}
		}
		const paint = rule.nodes.filter(
			( node ): node is postcss.Declaration => node.type === 'decl' && PAINT.test( node.prop )
		);
		if ( paint.length ) {
			paints.push( { selectors, paint } );
		}
	} );
	return { byClass, paints, resolve: customProperties( root ) };
}

/**
 * The colour an icon's currentColor takes: the nearest `color` the stylesheet gives the icon or an
 * element around it by one of its classes, its custom properties followed, or the page's ink.
 */
function colourOf( icon: Element, styles: IconStyles, fallback: string ) {
	for (
		let element: Node | null = icon;
		element && isElement( element );
		element = element.parentNode as Node | null
	) {
		for ( const name of classesOf( element ) ) {
			let found: string | undefined;
			for ( const rule of styles.byClass.get( name.replace( /[^\w-]/gu, '' ) ) ?? [] ) {
				rule.walkDecls( 'color', ( decl ) => {
					found = styles.resolve( decl.value );
				} );
				if ( found ) {
					break;
				}
			}
			if ( found && ! /currentcolor|inherit/iu.test( found ) ) {
				return found;
			}
		}
	}
	return fallback;
}

/**
 * The paint the stylesheet gives an icon and its shapes, written on them: a picture of its own
 * takes none from the page. A rule counts where its last part names the shape (by tag and classes)
 * and every other class it names is on an element around it.
 */
function paintInline( icon: Element, styles: IconStyles, colour: string ) {
	const resolve = ( value: string ) => styles.resolve( value ).replace( /currentcolor/giu, colour );
	const shapes: Element[] = [];
	const walk = ( element: Element ) => {
		shapes.push( element );
		elementsOf( element ).forEach( walk );
	};
	walk( icon );
	const around = ( element: Element ) => {
		const names = new Set< string >();
		for (
			let up: Node | null = element;
			up && isElement( up );
			up = up.parentNode as Node | null
		) {
			classesOf( up ).forEach( ( name ) => names.add( name ) );
		}
		return names;
	};
	for ( const { selectors, paint } of styles.paints ) {
		for ( const selector of selectors ) {
			if ( /[:[]/u.test( selector ) ) {
				continue;
			}
			const parts = selector.trim().split( /\s*[\s>+~]\s*/u );
			const last = /^([a-z]+)?((?:\.[\w-]+)*)$/iu.exec( parts[ parts.length - 1 ] ?? '' );
			if ( ! last ) {
				continue;
			}
			const tag = last[ 1 ]?.toLowerCase();
			const own = last[ 2 ].split( '.' ).filter( Boolean );
			const others =
				parts
					.slice( 0, -1 )
					.join( ' ' )
					.match( /\.[\w-]+/gu )
					?.map( ( name ) => name.slice( 1 ) ) ?? [];
			for ( const shape of shapes ) {
				if (
					( tag && shape.tagName !== tag ) ||
					! own.every( ( name ) => classesOf( shape ).includes( name ) ) ||
					( ! tag && ! own.length )
				) {
					continue;
				}
				const names = around( shape.parentNode as Element );
				if ( ! own.length && ! others.some( ( name ) => names.has( name ) ) ) {
					continue;
				}
				const style = [
					attr( shape, 'style' ) ?? '',
					...paint.map( ( decl ) => `${ decl.prop }: ${ resolve( decl.value ) }` ),
				]
					.filter( Boolean )
					.join( '; ' );
				shape.attrs = [
					...shape.attrs.filter( ( each ) => each.name !== 'style' ),
					{ name: 'style', value: style },
				];
			}
		}
	}
}

/** Whether an icon is drawn in the text's colour alone, so a mask can keep it following that colour. */
const drawnInInk = ( svg: string ) =>
	[ ...svg.matchAll( /(?:fill|stroke|stop-color)(?:="|:\s*)([^";]+)/gu ) ].every( ( [ , paint ] ) =>
		/^(none|transparent|currentcolor)$/iu.test( paint.trim() )
	) && /currentcolor/iu.test( svg );

/**
 * Each inline SVG as a file of its own and an image in its place: a mask over the text's colour
 * where it is drawn in that alone, or else drawn in the colour it took on the page.
 */
function iconsAsFiles(
	nodes: Node[],
	css: string,
	fallback: string,
	save: ( svg: string ) => string
) {
	const root = postcss.parse( css );
	let styles: IconStyles | undefined;
	const visit = ( node: Node ) => {
		if ( ! ( 'childNodes' in node ) ) {
			return;
		}
		node.childNodes.forEach( ( child, index ) => {
			if ( isElement( child ) && child.tagName === 'svg' ) {
				styles ??= iconStyles( root );
				const colour = colourOf( child, styles, fallback );
				paintInline( child, styles, colour );
				const kept = child.attrs.filter(
					( each ) => ! [ 'class', 'aria-hidden', 'focusable', 'role' ].includes( each.name )
				);
				const drawn = `<svg xmlns="http://www.w3.org/2000/svg"${ kept
					.map( ( each ) => ` ${ each.name }="${ each.value }"` )
					.join( '' ) }>${ serialize( child ) }</svg>\n`;
				const ink = drawnInInk( drawn );
				const src = save( drawn.replace( /currentColor/gu, colour ) );
				const img = parseFragment(
					`<img class="${ attr( child, 'class' ) ?? '' } is-icon${ ink ? ' is-ink' : '' }"${
						ink ? ` style="mask:url(${ src }) center/contain no-repeat"` : ''
					} src="${ src }" alt="">`
				).childNodes[ 0 ] as Element;
				img.parentNode = node as Element;
				node.childNodes[ index ] = img;
			} else {
				visit( child );
			}
		} );
	};
	const holder = parseFragment( '' );
	holder.childNodes = nodes as typeof holder.childNodes;
	nodes.forEach( ( node ) => {
		( node as Element ).parentNode = holder as never;
	} );
	visit( holder as unknown as Node );
	return holder.childNodes as Node[];
}

/** The class WordPress knows an image of the media library by. */
const MEDIA_CLASS = /\bwp-image-(\d+)\b/u;

/** The images of the media library marked as its own. */
function markMedia( nodes: Node[], media: ReadonlyMap< string, number > ): Node[] {
	for ( const element of nodes.filter( isElement ) ) {
		const id = element.tagName === 'img' && media.get( attr( element, 'src' ) ?? '' );
		if ( id ) {
			element.attrs = [
				...element.attrs.filter( ( { name } ) => name !== 'class' ),
				{
					name: 'class',
					value: [ attr( element, 'class' ), `wp-image-${ id }` ].filter( Boolean ).join( ' ' ),
				},
			];
		}
		markMedia( element.childNodes, media );
	}
	return nodes;
}

const group = ( element: Element, tagName: string, innerBlocks: BlockSpec[] ): BlockSpec => ( {
	name: 'core/group',
	attributes: {
		...( tagName === 'div' ? {} : { tagName } ),
		className: classOf( element ),
		...( attr( element, 'aria-label' ) && { ariaLabel: attr( element, 'aria-label' ) } ),
		...( attr( element, 'id' ) && { anchor: attr( element, 'id' ) } ),
		layout: { type: 'default' },
	},
	innerBlocks,
} );

/** A list of the site's own posts, marked up as `data-posts="<type>:<count>"`: a query loop. */
function queryOf( element: Element ): BlockSpec | undefined {
	const [ , postType, perPage ] =
		/^([\w-]+):(\d+)$/u.exec( attr( element, 'data-posts' ) ?? '' ) ?? [];
	return postType
		? {
				name: 'core/query',
				attributes: {
					className: classOf( element ),
					query: {
						postType,
						perPage: Number( perPage ),
						pages: 0,
						offset: 0,
						order: 'desc',
						orderBy: 'date',
						inherit: false,
					},
				},
				innerBlocks: blocksOf( element.childNodes ),
		  }
		: undefined;
}

/** What a post shows in such a list, marked up as `data-post="<field>"`. */
function postFieldOf( element: Element ): BlockSpec | undefined {
	const field = ( name: string, attributes = {} ) => ( {
		name,
		attributes: { className: classOf( element ), ...attributes },
		innerBlocks: [],
	} );
	switch ( attr( element, 'data-post' ) ) {
		case 'title':
			return field( 'core/post-title', {
				isLink: true,
				level: Number( /^h([1-6])$/u.exec( element.tagName )?.[ 1 ] ?? 3 ),
			} );
		case 'date':
			return field( 'core/post-date' );
		case 'excerpt':
			return field( 'core/post-excerpt' );
		case 'image':
			return field( 'core/post-featured-image' );
	}
}

/** The blocks markup is made of: groups, lists, images, details, headings, paragraphs and runs of words, each keeping its classes. */
function blocksOf( nodes: Node[] ): BlockSpec[] {
	const blocks: BlockSpec[] = [];
	let run: Node[] = [];
	const flush = () => {
		if ( run.some( ( node ) => ! blank( node ) ) ) {
			blocks.push( {
				name: 'core/paragraph',
				attributes: {
					className: RUN,
					content: words( run.map( ( node ) => serializeOuter( node ) ).join( '' ) ),
				},
				innerBlocks: [],
			} );
		}
		run = [];
	};
	for ( const node of nodes ) {
		if ( node.nodeName === '#comment' ) {
			continue;
		}
		const live = isElement( node ) && ( queryOf( node ) ?? postFieldOf( node ) );
		if ( live ) {
			flush();
			blocks.push( live );
			continue;
		}
		if ( isElement( node ) && empty( node ) && ! [ 'hr', 'br' ].includes( node.tagName ) ) {
			flush();
			blocks.push( group( node, GROUPS.has( node.tagName ) ? node.tagName : 'div', [] ) );
			continue;
		}
		if ( inline( node ) ) {
			run.push( node );
			continue;
		}
		flush();
		const element = node as Element;
		const tag = element.tagName;
		const children = elementsOf( element );
		if ( GROUPS.has( tag ) ) {
			blocks.push( group( element, tag, blocksOf( element.childNodes ) ) );
		} else if ( ! BLOCKS.has( tag ) ) {
			// An inline element around blocks (a card that is one link) can't stay inline: its box is kept as a group.
			blocks.push( group( element, 'div', blocksOf( element.childNodes ) ) );
		} else if ( tag === 'ul' && attr( element.parentNode as Element, 'data-posts' ) ) {
			blocks.push( {
				name: 'core/post-template',
				attributes: { className: classOf( element ) },
				innerBlocks: blocksOf( children[ 0 ]?.childNodes ?? [] ),
			} );
		} else if ( tag === 'ul' || tag === 'ol' ) {
			blocks.push( {
				name: 'core/list',
				attributes: { ordered: tag === 'ol', className: classOf( element ) },
				innerBlocks: children.map( ( item ) => ( {
					name: 'core/list-item',
					attributes: { className: classOf( item ), content: words( serialize( item ) ) },
					innerBlocks: [],
				} ) ),
			} );
		} else if ( tag === 'figure' && children[ 0 ]?.tagName === 'img' && children.length <= 2 ) {
			const [ img, caption ] = children;
			if ( caption && caption.tagName !== 'figcaption' ) {
				blocks.push( group( element, 'div', blocksOf( element.childNodes ) ) );
				continue;
			}
			const id = MEDIA_CLASS.exec( attr( img, 'class' ) ?? '' )?.[ 1 ];
			blocks.push( {
				name: 'core/image',
				attributes: {
					...( id && { id: Number( id ), sizeSlug: 'full' } ),
					url: attr( img, 'src' ),
					alt: attr( img, 'alt' ) ?? '',
					className: classOf( element ),
					...( caption && { caption: words( serialize( caption ) ) } ),
				},
				innerBlocks: [],
			} );
		} else if ( tag === 'figure' ) {
			blocks.push( group( element, 'div', blocksOf( element.childNodes ) ) );
		} else if ( tag === 'details' ) {
			const summary = children.find( ( child ) => child.tagName === 'summary' );
			blocks.push( {
				name: 'core/details',
				attributes: {
					className: classOf( element ),
					summary: summary ? summaryOf( summary ) : '',
					showContent: attr( element, 'open' ) !== undefined,
				},
				innerBlocks: blocksOf( element.childNodes.filter( ( child ) => child !== summary ) ),
			} );
		} else if ( tag === 'hr' ) {
			blocks.push( {
				name: 'core/separator',
				attributes: { className: classOf( element ) },
				innerBlocks: [],
			} );
		} else if ( tag === 'pre' ) {
			blocks.push( {
				name: 'core/preformatted',
				attributes: { className: classOf( element ), content: serialize( element ) },
				innerBlocks: [],
			} );
		} else if ( tag === 'table' ) {
			const rows = ( within: Element ) =>
				elementsOf( within )
					.flatMap( ( child ) =>
						child.tagName === 'tr'
							? [ child ]
							: child.tagName.startsWith( 't' )
							? elementsOf( child )
							: []
					)
					.filter( ( row ) => row.tagName === 'tr' )
					.map( ( row ) => ( {
						cells: elementsOf( row ).map( ( cell ) => ( {
							content: words( serialize( cell ) ),
							tag: cell.tagName,
						} ) ),
					} ) );
			const head = children.find( ( child ) => child.tagName === 'thead' );
			blocks.push( {
				name: 'core/table',
				attributes: {
					className: classOf( element ),
					head: head ? rows( head ) : [],
					body: rows( {
						...element,
						childNodes: element.childNodes.filter( ( child ) => child !== head ),
					} as Element ),
				},
				innerBlocks: [],
			} );
		} else {
			const heading = /^h[1-6]$/u.test( tag );
			blocks.push( {
				name: heading ? 'core/heading' : 'core/paragraph',
				attributes: {
					...( heading ? { level: Number( tag.slice( 1 ) ) } : {} ),
					className: classOf( element ),
					content: words( serialize( element ) ),
				},
				innerBlocks: [],
			} );
		}
	}
	flush();
	return blocks;
}

/**
 * The blocks a page's markup is made of, every element keeping its classes so its stylesheet still
 * draws it. Inline SVGs become files (`saveIcon` returns each one's address), painted as they were.
 */
export function blocksFromHtml(
	html: string,
	options: {
		css: string;
		ink: string;
		saveIcon: ( svg: string ) => string;
		/** The ids of the page's images in the media library, by their address. */
		media?: ReadonlyMap< string, number >;
	}
): BlockSpec[] {
	return blocksOf(
		iconsAsFiles(
			markMedia( withoutScripts( parseFragment( html ).childNodes ), options.media ?? new Map() ),
			options.css,
			options.ink,
			options.saveIcon
		)
	);
}
