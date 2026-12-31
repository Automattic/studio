import { pageBrowser, pageBrowserCheck, type PageSignIn } from '@studio/agent/core/pages';
import { sidewaysScroll } from '@studio/agent/core/sideways-scroll';

/**
 * Viewports mirror `take_screenshot` so the DOM the agent inspects matches the
 * pixels it sees. Layout-dependent issues (constrained width, column stacking)
 * differ between desktop and mobile, so the agent picks the one it is
 * diagnosing.
 */
const INSPECT_VIEWPORTS = {
	desktop: { width: 1040, height: 1248 },
	mobile: { width: 390, height: 844 },
} as const;

export type InspectViewport = keyof typeof INSPECT_VIEWPORTS;

/**
 * Curated, design-relevant computed-style properties. The full computed style
 * is hundreds of properties; this set covers the layout, box, background,
 * typography, flex/grid, and interaction concerns the polish loop reasons
 * about, while keeping the tool output small.
 */
const COMPUTED_PROPERTIES = [
	'display',
	'position',
	'width',
	'height',
	'max-width',
	'min-height',
	'box-sizing',
	'margin-top',
	'margin-right',
	'margin-bottom',
	'margin-left',
	'padding-top',
	'padding-right',
	'padding-bottom',
	'padding-left',
	'background-color',
	'background-image',
	'color',
	'border-top-width',
	'border-style',
	'border-color',
	'border-radius',
	'box-shadow',
	'opacity',
	'font-family',
	'font-size',
	'font-weight',
	'line-height',
	'letter-spacing',
	'text-align',
	'text-decoration-line',
	'flex-direction',
	'flex-wrap',
	'justify-content',
	'align-items',
	'gap',
	'column-gap',
	'row-gap',
	'grid-template-columns',
	'transform',
	'transition',
	'cursor',
] as const;

// The values that say nothing is set. Most of an element's styles have them, so
// they are left out of the report.
const UNSET_VALUES: Partial< Record< ( typeof COMPUTED_PROPERTIES )[ number ], string[] > > = {
	position: [ 'static' ],
	'max-width': [ 'none' ],
	'min-height': [ '0px', 'auto' ],
	'box-sizing': [ 'border-box' ],
	'margin-top': [ '0px' ],
	'margin-right': [ '0px' ],
	'margin-bottom': [ '0px' ],
	'margin-left': [ '0px' ],
	'padding-top': [ '0px' ],
	'padding-right': [ '0px' ],
	'padding-bottom': [ '0px' ],
	'padding-left': [ '0px' ],
	'background-color': [ 'rgba(0, 0, 0, 0)' ],
	'background-image': [ 'none' ],
	'border-top-width': [ '0px' ],
	'border-style': [ 'none' ],
	'border-radius': [ '0px' ],
	'box-shadow': [ 'none' ],
	opacity: [ '1' ],
	'letter-spacing': [ 'normal' ],
	'text-align': [ 'start' ],
	'text-decoration-line': [ 'none' ],
	'flex-direction': [ 'row' ],
	'flex-wrap': [ 'nowrap' ],
	'justify-content': [ 'normal' ],
	'align-items': [ 'normal' ],
	gap: [ 'normal' ],
	'column-gap': [ 'normal' ],
	'row-gap': [ 'normal' ],
	'grid-template-columns': [ 'none' ],
	transform: [ 'none' ],
	transition: [ 'all', 'all 0s ease 0s' ],
	cursor: [ 'auto' ],
};

type ComputedStyle = Record< string, string >;

/** The styles that are set. An element without a border still computes a color for one. */
function setStyles( style: ComputedStyle ): ComputedStyle {
	const unset: Partial< Record< string, string[] > > = UNSET_VALUES;
	return Object.fromEntries(
		Object.entries( style ).filter(
			( [ property, value ] ) =>
				! unset[ property ]?.includes( value ) &&
				! ( property === 'border-color' && style[ 'border-style' ] === 'none' )
		)
	);
}

/** The styles of `style` whose value is not the one in `base`. */
function changedStyles( style: ComputedStyle, base: ComputedStyle ): ComputedStyle {
	return Object.fromEntries(
		Object.entries( style ).filter( ( [ property, value ] ) => base[ property ] !== value )
	);
}

// Classes WordPress generates per block instance or repeats from another class on the same
// element. They add nothing to `is-layout-constrained`, `alignfull` and the block's own class.
const GENERATED_CLASS = /^(wp-container-|wp-elements-|wp-block-.+-is-layout-)/;

/** An ancestor as `tag.class.class`, without generated classes. `body` carries only page classes. */
function trimAncestor( ancestor: string ): string {
	const [ tag, ...classes ] = ancestor.split( '.' );
	if ( tag === 'body' ) {
		return tag;
	}
	return [ tag, ...classes.filter( ( name ) => ! GENERATED_CLASS.test( name ) ) ].join( '.' );
}

const MAX_MATCHES_PER_SELECTOR = 5;
const HTML_PREVIEW_LENGTH = 240;
const ANCESTOR_DEPTH = 6;

export interface DesignInspectionOptions {
	selectors: string[];
	viewport: InspectViewport;
	colorScheme?: 'light' | 'dark';
	includeHover?: boolean;
	allowUrl?: ( url: string ) => boolean;
	siteCertificate?: boolean;
	signIn?: PageSignIn;
}

/**
 * Reads the rendered elements `selectors` match on a page: their box, a curated set of computed
 * styles and their ancestors. A selector's later matches give only the styles that differ from its
 * first match, and `includeHover` gives the styles that change while the first match is hovered.
 */
export async function inspectPage(
	url: string,
	{
		selectors,
		viewport,
		colorScheme,
		includeHover,
		allowUrl,
		siteCertificate,
		signIn,
	}: DesignInspectionOptions
) {
	const page = await pageBrowser().open(
		{ url, signIn },
		{
			viewport: INSPECT_VIEWPORTS[ viewport ],
			reducedMotion: true,
			...( colorScheme ? { colorScheme } : {} ),
			allowUrl,
			siteCertificate,
		}
	);
	try {
		const browserCheck = pageBrowserCheck( page );
		if ( signIn ) {
			await page.addStyleTag( {
				content: '#wpadminbar { display: none !important; } html { margin-top: 0 !important; }',
			} );
		}
		await page.evaluate(
			() => new Promise< void >( ( resolve ) => requestAnimationFrame( () => resolve() ) )
		);

		const report = await page.evaluate(
			( { selectors, properties, maxMatches, htmlPreviewLength, ancestorDepth } ) => {
				const describeNode = ( el: Element ) => {
					const classList = Array.from( el.classList );
					const style = getComputedStyle( el );
					const computed: Record< string, string > = {};
					for ( const prop of properties ) {
						computed[ prop ] = style.getPropertyValue( prop ).trim();
					}
					const rect = el.getBoundingClientRect();
					const html = el.innerHTML.replace( /\s+/g, ' ' ).trim();
					return {
						tag: el.tagName.toLowerCase(),
						id: el.id || undefined,
						classes: classList,
						boundingBox: {
							x: Math.round( rect.x ),
							y: Math.round( rect.y ),
							width: Math.round( rect.width ),
							height: Math.round( rect.height ),
						},
						computedStyle: computed,
						innerHTMLPreview:
							html.length > htmlPreviewLength ? html.slice( 0, htmlPreviewLength ) + '…' : html,
					};
				};

				const ancestorChain = ( el: Element ): string[] => {
					const chain: string[] = [];
					let current = el.parentElement;
					let depth = 0;
					while ( current && current.tagName !== 'HTML' && depth < ancestorDepth ) {
						const classes = Array.from( current.classList );
						chain.push(
							`${ current.tagName.toLowerCase() }${
								classes.length ? '.' + classes.join( '.' ) : ''
							}`
						);
						current = current.parentElement;
						depth++;
					}
					return chain;
				};

				return selectors.map( ( selector ) => {
					let elements: Element[];
					try {
						elements = Array.from( document.querySelectorAll( selector ) );
					} catch ( error ) {
						return {
							selector,
							error: `Invalid selector: ${
								error instanceof Error ? error.message : String( error )
							}`,
						};
					}
					return {
						selector,
						matchCount: elements.length,
						matches: elements.slice( 0, maxMatches ).map( ( el, index ) => ( {
							...describeNode( el ),
							ancestors: index === 0 ? ancestorChain( el ) : undefined,
						} ) ),
					};
				} );
			},
			{
				selectors: selectors,
				properties: COMPUTED_PROPERTIES as readonly string[] as string[],
				maxMatches: MAX_MATCHES_PER_SELECTOR,
				htmlPreviewLength: HTML_PREVIEW_LENGTH,
				ancestorDepth: ANCESTOR_DEPTH,
			}
		);

		let hover:
			| Array< { selector: string; changedStyle?: ComputedStyle; error?: string } >
			| undefined;
		if ( includeHover ) {
			hover = [];
			for ( const selector of selectors ) {
				try {
					await page.hover( selector, { timeout: 2000 } );
					const computedStyle = await page.evaluate(
						( { sel, properties } ) => {
							const el = document.querySelector( sel );
							if ( ! el ) {
								return undefined;
							}
							const style = getComputedStyle( el );
							const computed: Record< string, string > = {};
							for ( const prop of properties ) {
								computed[ prop ] = style.getPropertyValue( prop ).trim();
							}
							return computed;
						},
						{ sel: selector, properties: COMPUTED_PROPERTIES as readonly string[] as string[] }
					);
					const resting = report.find( ( entry ) => entry.selector === selector )?.matches?.[ 0 ]
						?.computedStyle;
					hover.push( {
						selector,
						changedStyle:
							computedStyle &&
							( resting ? changedStyles( computedStyle, resting ) : setStyles( computedStyle ) ),
					} );
					await page.mouse.move( 0, 0 );
				} catch ( error ) {
					hover.push( {
						selector,
						error: `Could not hover: ${ error instanceof Error ? error.message : String( error ) }`,
					} );
				}
			}
		}

		return {
			viewportWidth: INSPECT_VIEWPORTS[ viewport ].width,
			browserCheck,
			sidewaysScroll: await sidewaysScroll( page ),
			selectors: report.map( ( entry ) =>
				entry.matches
					? {
							...entry,
							matches: entry.matches.map( ( { computedStyle, ancestors, ...match }, index ) => ( {
								...match,
								...( index === 0
									? { computedStyle: setStyles( computedStyle ) }
									: {
											differsFromFirst: changedStyles(
												computedStyle,
												entry.matches[ 0 ].computedStyle
											),
									  } ),
								...( ancestors ? { ancestors: ancestors.map( trimAncestor ) } : {} ),
							} ) ),
					  }
					: entry
			),
			hover,
		};
	} finally {
		await page.close();
	}
}
