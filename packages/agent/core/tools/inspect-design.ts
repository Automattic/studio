import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { checkPageUrl, isStudioSiteUrl } from '@studio/agent/core/page-urls';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { liveSignIn } from '@studio/agent/core/site-access';
import { defineTool, REMOTE_READ } from './define-tool';
import {
	browserCheckWarning,
	SCREENSHOT_COLOR_SCHEME_DESCRIPTION,
	SCREENSHOT_COLOR_SCHEME_VALUES,
} from './screenshot-helpers';
import { ToolError } from './tool-error';
import { textResult } from './utils';
import type { InspectViewport } from '@studio/agent/core/design-inspection';

// The tool is the same for text-only models; only how the prompt introduces it
// changes, since they cannot pair it with a capture.
export function createInspectDesignTool( { visionEnabled }: { visionEnabled: boolean } ) {
	return defineTool(
		'inspect_design',
		'Inspects the RENDERED DOM of a live page to diagnose visual issues at their root cause. ' +
			"Given CSS selectors, returns each matched element's tag and class list, bounding box (so you can see actual rendered width/height vs intent), " +
			'the start of its inner HTML, curated computed styles (box model, background, typography, flex/grid, borders), ' +
			'and the ancestor chain of layout classes (is-layout-constrained, alignfull, wp-block-group) that controls width and spacing. ' +
			'Margin, padding, background, border, shadow, flex/grid, position, transform, opacity, text-align and letter-spacing styles that are not listed have their default value, such as `0px`, `none` or `normal`. ' +
			"A selector's first match lists its styles in `computedStyle`. Each later match lists in `differsFromFirst` only the styles that differ from the first match; an empty object means the same styles. " +
			'Pass `includeHover: true` to also get, in `hover`, the styles that change while hovering the first match (`changedStyle`; empty when nothing changes) — use this for button/link hover states. ' +
			'Pair this with take_screenshot: the screenshot shows the symptom, inspect_design shows the cause. ' +
			'Pass `colorScheme: "light"` or `colorScheme: "dark"` to inspect styles under the same prefers-color-scheme mode used by take_screenshot. ' +
			'Use it before editing CSS so you target the element that actually carries the style (e.g. .wp-block-button__link, not the .wp-block-button wrapper) instead of guessing.',
		{
			url: Type.String( { description: 'The URL of the running site page to inspect' } ),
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
						'When true, also reports the styles that change on the first match of each selector while it is hovered. Use for button/link hover diagnosis.',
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
			context.onProgress(
				`Inspecting ${ args.selectors.length } selector(s) on ${ args.url } (${ viewport }${
					args.colorScheme ? `, ${ args.colorScheme }` : ''
				})…`
			);

			try {
				const inspection = await pageJobs.inspectDesign( args.url, {
					selectors: args.selectors,
					viewport,
					colorScheme: args.colorScheme,
					includeHover: args.includeHover,
					allowUrl: await checkPageUrl( args.url, context.host, context.liveSite?.url ),
					signIn: liveSignIn( context, args.url ),
					siteCertificate: await isStudioSiteUrl( args.url, context.host ),
				} );
				const { browserCheck, selectors: report, hover } = inspection;
				context.onProgress( `Inspected ${ args.selectors.length } selector(s) on ${ args.url }` );
				return textResult(
					JSON.stringify( {
						url: args.url,
						viewport,
						viewportWidth: inspection.viewportWidth,
						...( args.colorScheme ? { colorScheme: args.colorScheme } : {} ),
						...( browserCheck ? { warning: browserCheckWarning( browserCheck ) } : {} ),
						...( inspection.sidewaysScroll ? { sidewaysScroll: inspection.sidewaysScroll } : {} ),
						selectors: report,
						...( hover ? { hover } : {} ),
					} )
				);
			} catch ( error ) {
				throw new ToolError(
					`Design inspection failed: ${ error instanceof Error ? error.message : String( error ) }`,
					error
				);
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
