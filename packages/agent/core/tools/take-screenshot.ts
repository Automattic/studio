import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { toBase64 } from '@studio/agent/core/bytes';
import { pageJobs } from '@studio/agent/core/page-jobs';
import { checkPageUrl, isStudioSiteUrl, sitePageUrl } from '@studio/agent/core/page-urls';
import { platform } from '@studio/agent/core/platform';
import { liveSignIn, openSite, openSiteOf, type SiteAccess } from '@studio/agent/core/site-access';
import { defineTool, LOCAL_CHANGE } from './define-tool';
import {
	browserCheckWarning,
	saveScreenshotFile,
	SCREENSHOT_COLOR_SCHEME_VALUES,
	VIEWPORTS,
	type ScreenshotColorScheme,
} from './screenshot-helpers';
import { ToolError } from './tool-error';

const screenshotViewportSchema = Type.Enum( [ 'desktop', 'mobile', 'all' ], {
	description:
		'Viewport size: "desktop" (1040x1248), "mobile" (390x844), or "all" to capture both in one tool call. Defaults to desktop.',
} );
type ScreenshotViewportArgument = 'desktop' | 'mobile' | 'all';
type ScreenshotViewportType = keyof typeof VIEWPORTS;

const screenshotColorSchemeSchema = Type.Enum( [ ...SCREENSHOT_COLOR_SCHEME_VALUES, 'all' ], {
	description:
		'Color scheme to emulate: "light", "dark", or "all" to capture both. Defaults to the browser/system preference.',
} );
type ScreenshotColorSchemeArgument = ScreenshotColorScheme | 'all';

function resolveViewportTypes( viewport?: ScreenshotViewportArgument ): ScreenshotViewportType[] {
	if ( viewport === 'all' ) {
		return [ 'desktop', 'mobile' ];
	}
	return [ viewport ?? 'desktop' ];
}

function resolveColorSchemes(
	colorScheme?: ScreenshotColorSchemeArgument
): Array< ScreenshotColorScheme | undefined > {
	if ( colorScheme === 'all' ) {
		return [ ...SCREENSHOT_COLOR_SCHEME_VALUES ];
	}
	return [ colorScheme ];
}

function getCaptureLabel( target: {
	viewportType: ScreenshotViewportType;
	colorScheme?: ScreenshotColorScheme;
} ): string {
	return target.colorScheme
		? `${ target.viewportType } ${ target.colorScheme }`
		: target.viewportType;
}

function getCaptureListLabel(
	targets: Array< { viewportType: ScreenshotViewportType; colorScheme?: ScreenshotColorScheme } >
): string {
	return targets.map( getCaptureLabel ).join( ', ' );
}

const TEXT_ONLY_NOTE =
	'This model cannot view images, so the capture is not shown to you: verify the rendered page with inspect_design.';

// Text-only models still get the tool (it sets the theme screenshot) but no
// image block, which they would otherwise describe without seeing.
export function createTakeScreenshotTool( {
	visionEnabled,
	imageLink,
	userSeesCapture = true,
}: {
	visionEnabled: boolean;
	imageLink?: ( file: string ) => string;
	// False in a terminal session: no UI shows the capture, only its file path.
	userSeesCapture?: boolean;
} ) {
	return defineTool(
		'take_screenshot',
		'Takes a full-page screenshot of a page. Pass `url` for any address, or `nameOrPath` for a local Studio site with an optional `path` (defaults to `/`). When both `url` and `nameOrPath` are given, `url` is used and `nameOrPath` and `path` are ignored. ' +
			( visionEnabled
				? 'Returns the screenshot as an image that you can analyze visually; tall pages are scaled down to 2000 pixels on their longest side, and the saved file keeps full resolution. '
				: `${ TEXT_ONLY_NOTE } ` ) +
			'Supports desktop and mobile viewports; pass `viewport: "all"` when you need both for design verification. ' +
			'Pass `colorScheme: "light"`, `colorScheme: "dark"`, or `colorScheme: "all"` to verify pages that respond to prefers-color-scheme. ' +
			'Long pages are clipped at 8000 vertical pixels; the response reports the document height and whether more remains, and you can call again with `offset` to fetch the next slice. ' +
			'Use this to verify the site looks correct after building it. ' +
			( imageLink
				? 'Captures meant for the user come back with image lines to put in your reply, which show them; '
				: 'Captures are shown to the user in the chat by default; ' ) +
			'pass `display: false` for internal verification captures while iterating so the user only sees deliberate milestones.',
		{
			url: Type.Optional(
				Type.String( {
					description:
						'Absolute URL to screenshot. When set, this is used and `nameOrPath` and `path` are ignored.',
				} )
			),
			nameOrPath: Type.Optional(
				Type.String( {
					description:
						'Local site name or file system path. Used only when `url` is omitted; the site must be running.',
				} )
			),
			path: Type.Optional(
				Type.String( {
					description:
						'Site-relative path to screenshot with `nameOrPath` (for example "/", "/about"). Defaults to "/". A missing leading slash is added and extra leading slashes are collapsed. Ignored when `url` is set.',
				} )
			),
			viewport: Type.Optional( screenshotViewportSchema ),
			colorScheme: Type.Optional( screenshotColorSchemeSchema ),
			display: Type.Optional(
				Type.Boolean( {
					description:
						'Whether to show the capture to the user in the chat. Defaults to true; set false for internal verification captures the user does not need to see.',
				} )
			),
			offset: Type.Optional(
				Type.Number( {
					minimum: 0,
					description:
						'Y-offset in CSS pixels for the capture region. Defaults to 0 (top of page). When a previous call reports the page was clipped, pass `offset` equal to where that capture ended to fetch the next slice.',
				} )
			),
			themeScreenshot: Type.Optional(
				Type.String( {
					description:
						"The absolute path of a theme's directory in a Studio site (`<site path>/wp-content/themes/<slug>`): also saves the desktop capture there as screenshot.jpg, the theme's thumbnail in Appearance → Themes.",
				} )
			),
		},
		async ( args, context ) => {
			try {
				let url = args.url;
				let site: SiteAccess | undefined;
				if ( ! url ) {
					const nameOrPath = args.nameOrPath?.trim();
					if ( ! nameOrPath ) {
						throw new Error( 'Provide either `url` or `nameOrPath`.' );
					}
					site = await openSite( context, nameOrPath );
					url = sitePageUrl( site.url, args.path );
				}
				const allowUrl = await checkPageUrl( url, context.host, context.liveSite?.url );
				const siteCertificate = await isStudioSiteUrl( url, context.host );
				const signIn =
					liveSignIn( context, url ) ??
					( site && /^\/*wp-admin(\/|$)/.test( args.path?.trim() ?? '' )
						? site.signIn
						: undefined );
				const themeDirectory =
					args.themeScreenshot &&
					( context.liveSite
						? args.themeScreenshot
						: platform().path.resolve( args.themeScreenshot ) );
				const themeSite =
					themeDirectory &&
					( await openSiteOf( context, [ themeDirectory ] ).catch( () => {
						throw new Error(
							`themeScreenshot must be the absolute path of a theme directory in a Studio site (${ context.host.sitesRoot }/<site>/wp-content/themes/<slug>).`
						);
					} ) );
				const viewportTypes = resolveViewportTypes( args.viewport );
				if ( themeDirectory && ! viewportTypes.includes( 'desktop' ) ) {
					throw new Error( 'themeScreenshot needs a desktop capture.' );
				}
				const colorSchemes = resolveColorSchemes( args.colorScheme );
				const captureTargets = viewportTypes.flatMap( ( viewportType ) =>
					colorSchemes.map( ( colorScheme ) => ( { viewportType, colorScheme } ) )
				);
				const captureLabel = getCaptureListLabel( captureTargets );
				context.onProgress( `Taking ${ captureLabel } screenshot of ${ url }…` );
				const captures = await Promise.all(
					captureTargets.map( async ( { viewportType, colorScheme } ) => {
						const capture = await pageJobs.screenshot( { url, signIn }, VIEWPORTS[ viewportType ], {
							fullPage: true,
							format: 'jpeg',
							offset: args.offset,
							colorScheme,
							forModel: visionEnabled,
							allowUrl,
							siteCertificate,
						} );
						const screenshotFile = await saveScreenshotFile( context.host, capture.buffer, {
							viewportType,
							format: 'jpeg',
							colorScheme,
						} );
						// Progress lines persist in the CLI transcript (but not in the
						// desktop conversation history, where the inline artifact is the
						// UI), so this is the terminal user's only handle on the file.
						context.onProgress(
							`Saved ${ getCaptureLabel( { viewportType, colorScheme } ) } screenshot to ${
								screenshotFile.fileUrl
							}`
						);
						return {
							viewportType,
							colorScheme,
							path: screenshotFile.path,
							buffer: capture.buffer,
							modelImage: capture.modelImage,
							documentHeight: capture.documentHeight,
							capturedHeight: capture.capturedHeight,
							offset: capture.offset,
							clipped: capture.clipped,
							status: capture.status,
							browserCheck: capture.browserCheck,
							sidewaysScroll: capture.sidewaysScroll,
							mimeType: screenshotFile.mimeType,
							mediaWidgetPayload: {
								type: 'media',
								widgetProps: {
									url: screenshotFile.fileUrl,
									mediaKind: 'image',
									alt: `Screenshot of ${ url } (${ getCaptureLabel( {
										viewportType,
										colorScheme,
									} ) })`,
									mediaId: null,
									source: {
										type: 'local',
										path: screenshotFile.path,
										name: screenshotFile.name,
										mimeType: screenshotFile.mimeType,
									},
								},
							},
						};
					} )
				);
				const describeCapture = ( capture: ( typeof captures )[ number ] ): string => {
					const captureEnd = capture.offset + capture.capturedHeight;
					const label = getCaptureLabel( capture );
					const shown = capture.modelImage
						? `, shown at ${ capture.modelImage.width }x${ capture.modelImage.height }`
						: '';
					if ( capture.clipped ) {
						return `${ label }: captured rows ${ capture.offset }-${ captureEnd } of a ${ capture.documentHeight }px page${ shown }. Page was clipped; call again with offset:${ captureEnd } to fetch the next slice.`;
					}
					if ( capture.offset > 0 ) {
						return `${ label }: captured rows ${ capture.offset }-${ captureEnd } of a ${ capture.documentHeight }px page${ shown } (end of page).`;
					}
					return `${ label }: captured full page (${ capture.documentHeight }px tall${ shown }).`;
				};
				const captureLines = captures.map( ( capture ) =>
					[
						describeCapture( capture ),
						capture.status >= 400 && `The page answered HTTP ${ capture.status }.`,
						capture.browserCheck && browserCheckWarning( capture.browserCheck ),
						capture.sidewaysScroll,
						`Saved to ${ capture.path }`,
					]
						.filter( Boolean )
						.join( ' ' )
				);
				const textLines =
					captures.length === 1
						? [ `Screenshot captured — ${ captureLines[ 0 ] }` ]
						: [ 'Screenshots captured:', ...captureLines.map( ( line ) => `- ${ line }` ) ];
				const desktop = captures.find( ( capture ) => capture.viewportType === 'desktop' );
				if ( themeSite && desktop ) {
					const themeScreenshot = themeSite.resolve(
						platform().path.join( themeDirectory, 'screenshot.jpg' )
					);
					await themeSite.files.write( themeScreenshot, desktop.buffer );
					textLines.push(
						`Saved the desktop capture as the theme screenshot: ${ themeScreenshot }`
					);
				}
				if ( ! visionEnabled ) {
					textLines.push( TEXT_ONLY_NOTE );
				}
				if ( ! userSeesCapture ) {
					textLines.push(
						'The user does not see this capture: the terminal shows them only the saved file path.'
					);
				}
				if ( imageLink && args.display !== false ) {
					textLines.push(
						'To show the user, put these lines in your reply:',
						...captures.map(
							( capture ) =>
								`![Screenshot (${ getCaptureLabel( capture ) })](${ imageLink( capture.path ) })`
						)
					);
				}
				context.onProgress( `Screenshot captured (${ captureLabel })` );
				return {
					content: [
						{
							type: 'text' as const,
							text: textLines.join( '\n' ),
						},
						...( visionEnabled
							? captures.map( ( capture ) => ( {
									type: 'image' as const,
									data: toBase64( capture.modelImage?.buffer ?? capture.buffer ),
									mimeType: capture.mimeType,
							  } ) )
							: [] ),
					],
					...( args.display === false
						? {}
						: { studioArtifacts: captures.map( ( capture ) => capture.mediaWidgetPayload ) } ),
				};
			} catch ( error ) {
				throw new ToolError(
					`Screenshot failed: ${ error instanceof Error ? error.message : String( error ) }`,
					error
				);
			}
		},
		{
			settlesPendingWork: true,
			title: () => __( 'Take a screenshot' ),
			annotations: LOCAL_CHANGE,
			promptSnippet: visionEnabled
				? 'Take a full-page screenshot of a URL, or of a local site via `nameOrPath` and an optional `path` (supports desktop, mobile, or `viewport: "all"` for both). Use this to visually check the site after building it.'
				: 'Save a full-page screenshot of a URL, or of a local site via `nameOrPath` and an optional `path`, to a file (supports desktop, mobile, or `viewport: "all"` for both). You cannot view the image, but it still sets the theme screenshot.',
		}
	);
}

export const takeScreenshotTool = createTakeScreenshotTool( { visionEnabled: true } );
