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

const MAX_MATCHES_PER_SELECTOR = 5;
const HTML_PREVIEW_LENGTH = 400;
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
 * styles and their ancestors, and with `includeHover` their styles while hovered.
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
					const html = el.outerHTML;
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
						outerHTMLPreview:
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
			| Array< { selector: string; computedStyle?: Record< string, string >; error?: string } >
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
					hover.push( { selector, computedStyle } );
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
			selectors: report,
			hover,
		};
	} finally {
		await page.close();
	}
}
