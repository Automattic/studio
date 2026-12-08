import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { resolveSitePageUrl, SITE_PAGE_URL_PARAMETERS } from '@studio/agent/node/headless';
import { checkPageUrl, isStudioSiteUrl } from '@studio/agent/node/page-urls';
import { openPage, pageBrowserCheck } from '@studio/agent/node/pages';
import { defineTool, REMOTE_READ } from './define-tool';
import {
	browserCheckWarning,
	screenshotPageOptions,
	SCREENSHOT_COLOR_SCHEME_DESCRIPTION,
	SCREENSHOT_COLOR_SCHEME_VALUES,
} from './screenshot-helpers';
import { textResult } from './utils';
import type { Page } from 'playwright';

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

type InspectViewport = keyof typeof INSPECT_VIEWPORTS;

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

// The tool is the same for text-only models; only how the prompt introduces it
// changes, since they cannot pair it with a capture.
export function createInspectDesignTool( { visionEnabled }: { visionEnabled: boolean } ) {
	return defineTool(
		'inspect_design',
		'Inspects the RENDERED DOM of a live page (a `url`, or a local site given `nameOrPath` with an optional `path`: its frontend for a headless site) to diagnose visual issues at their root cause. ' +
			"Given CSS selectors, returns each matched element's tag and class list, bounding box (so you can see actual rendered width/height vs intent), " +
			'curated computed styles (box model, background, typography, flex/grid, borders), ' +
			'and the ancestor chain of layout classes (is-layout-constrained, alignfull, wp-block-group) that controls width and spacing. ' +
			'Pass `includeHover: true` to also capture computed styles while hovering the first match — use this for button/link hover states. ' +
			'Pair this with take_screenshot: the screenshot shows the symptom, inspect_design shows the cause. ' +
			'Pass `colorScheme: "light"` or `colorScheme: "dark"` to inspect styles under the same prefers-color-scheme mode used by take_screenshot. ' +
			'Use it before editing CSS so you target the element that actually carries the style (e.g. .wp-block-button__link, not the .wp-block-button wrapper) instead of guessing.',
		{
			...SITE_PAGE_URL_PARAMETERS,
			selectors: Type.Array( Type.String(), {
				minItems: 1,
				description:
					'CSS selectors to inspect, e.g. [".hero", ".wp-block-button", ".wp-block-button__link", ".wp-block-column"]. Each is queried against the rendered page.',
			} ),
			viewport: Type.Optional(
				Type.Enum( [ 'desktop', 'mobile' ], {
					description:
						'Viewport to render at: "desktop" (1040px wide) or "mobile" (390px wide). Defaults to desktop. Use "mobile" to diagnose responsive issues.',
				} )
			),
			includeHover: Type.Optional(
				Type.Boolean( {
					description:
						'When true, also captures the computed styles of the first match of each selector while it is hovered. Use for button/link hover diagnosis.',
				} )
			),
			colorScheme: Type.Optional(
				Type.Enum( SCREENSHOT_COLOR_SCHEME_VALUES, {
					description: SCREENSHOT_COLOR_SCHEME_DESCRIPTION,
				} )
			),
		},
		async ( args, context ) => {
			const viewport: InspectViewport = ( args.viewport as InspectViewport ) ?? 'desktop';
			const url = await resolveSitePageUrl( context.host, args );
			context.onProgress(
				`Inspecting ${ args.selectors.length } selector(s) on ${ url } (${ viewport }${
					args.colorScheme ? `, ${ args.colorScheme }` : ''
				})…`
			);

			let page: Page | undefined;
			try {
				const allowUrl = await checkPageUrl( url, context.host );
				page = await openPage(
					{ url: url },
					{
						viewport: INSPECT_VIEWPORTS[ viewport ],
						...screenshotPageOptions( args.colorScheme ),
						allowUrl,
						siteCertificate: await isStudioSiteUrl( url, context.host ),
					}
				);
				const browserCheck = pageBrowserCheck( page );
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
						selectors: args.selectors,
						properties: COMPUTED_PROPERTIES as readonly string[] as string[],
						maxMatches: MAX_MATCHES_PER_SELECTOR,
						htmlPreviewLength: HTML_PREVIEW_LENGTH,
						ancestorDepth: ANCESTOR_DEPTH,
					}
				);

				let hover:
					| Array< { selector: string; computedStyle?: Record< string, string >; error?: string } >
					| undefined;
				if ( args.includeHover ) {
					hover = [];
					for ( const selector of args.selectors ) {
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
								error: `Could not hover: ${
									error instanceof Error ? error.message : String( error )
								}`,
							} );
						}
					}
				}

				context.onProgress( `Inspected ${ args.selectors.length } selector(s) on ${ url }` );
				return textResult(
					JSON.stringify(
						{
							url,
							viewport,
							viewportWidth: INSPECT_VIEWPORTS[ viewport ].width,
							...( args.colorScheme ? { colorScheme: args.colorScheme } : {} ),
							...( browserCheck ? { warning: browserCheckWarning( browserCheck ) } : {} ),
							selectors: report,
							...( hover ? { hover } : {} ),
						},
						null,
						2
					)
				);
			} catch ( error ) {
				throw new Error(
					`Design inspection failed: ${ error instanceof Error ? error.message : String( error ) }`
				);
			} finally {
				await page?.close();
			}
		},
		{
			settlesPendingWork: true,
			title: () => __( 'Inspect a page design' ),
			annotations: REMOTE_READ,
			promptSnippet: visionEnabled
				? 'Inspect the rendered DOM and computed styles of a page by CSS selector to root-cause visual issues. Pair with take_screenshot when verifying or polishing a design.'
				: 'Inspect the rendered DOM and computed styles of a page by CSS selector. This is your verification tool: read widths, positions, and padding from it instead of looking at a capture.',
		}
	);
}

export const inspectDesignTool = createInspectDesignTool( { visionEnabled: true } );
