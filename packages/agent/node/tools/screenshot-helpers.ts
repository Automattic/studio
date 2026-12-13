import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openPage, pageBrowserCheck, pageStatus, type PageSignIn } from '@studio/agent/node/pages';
import type { StudioAgentHost } from '@studio/agent/node/host';
import type { Page } from 'playwright';

/**
 * Tall portrait viewport used by `take_screenshot` for full-page captures
 * where the agent wants to inspect the whole scrolled page at once.
 */
export const VIEWPORTS = {
	desktop: { width: 1040, height: 1248 },
	mobile: { width: 390, height: 844 },
} as const;

/**
 * Quality used when re-encoding a screenshot as JPEG for vision-model input.
 * Full-page PNG captures can run to multiple megabytes; the wpcom AI proxy
 * rejects oversized request bodies with an empty 400 before they ever reach
 * the model. JPEG at this quality compresses long page captures by roughly
 * 5–10× with no perceptible loss of layout fidelity for the agent.
 */
const MODEL_JPEG_QUALITY = 80;

/**
 * Anthropic's vision API rejects images whose pixel width OR height exceeds
 * 8000. Long full-page captures of design-heavy sites blow past this in the
 * height dimension; clip the capture region to keep us inside the limit and
 * let callers pass `offset` to fetch subsequent slices on follow-up calls.
 */
const MAX_IMAGE_DIMENSION_PX = 8000;

// pi re-encodes larger tool images as much heavier PNGs, and Anthropic rejects
// larger images in requests carrying more than 20 of them.
const MODEL_IMAGE_MAX_EDGE_PX = 2000;

const IMAGE_SETTLE_TIMEOUT_MS = 3000;

export type ScreenshotFormat = 'png' | 'jpeg';

export const SCREENSHOT_COLOR_SCHEME_VALUES = [ 'light', 'dark' ] as const;
export type ScreenshotColorScheme = ( typeof SCREENSHOT_COLOR_SCHEME_VALUES )[ number ];
export const SCREENSHOT_COLOR_SCHEME_DESCRIPTION =
	'Color scheme to emulate: "light" or "dark". Defaults to the browser/system preference.';

/**
 * The page options shared by every tool that renders a page for the agent, so
 * `inspect_design` reports styles under the same prefers-color-scheme mode
 * `take_screenshot` renders.
 */
export function screenshotPageOptions( colorScheme?: ScreenshotColorScheme ) {
	return { reducedMotion: true, ...( colorScheme ? { colorScheme } : {} ) };
}

// Worded as evidence: a site's own loading screen can read like a check.
export function browserCheckWarning( check: string ): string {
	return `The page looks like a bot-protection check, not the requested page: it still read "${ check }" after waiting for it to clear.`;
}

export interface ScreenshotCapture {
	buffer: Uint8Array;
	modelImage?: { buffer: Uint8Array; width: number; height: number };
	documentHeight: number;
	/** Bottom edge of the lowest visible element, in CSS pixels from the top. */
	contentHeight: number;
	capturedHeight: number;
	offset: number;
	clipped: boolean;
	/** The HTTP status of the page's own response; 0 for a rendered document. */
	status: number;
	/** The text of a bot-protection check the page still showed, captured instead of the page. */
	browserCheck?: string;
}

/** A JPEG copy that fits {@link MODEL_IMAGE_MAX_EDGE_PX}, or undefined when the capture already does. */
async function scaleForModel(
	page: Page,
	capture: Uint8Array,
	width: number,
	height: number
): Promise< ScreenshotCapture[ 'modelImage' ] > {
	const scale = MODEL_IMAGE_MAX_EDGE_PX / Math.max( width, height );
	if ( scale >= 1 ) {
		return undefined;
	}
	const size = { width: Math.round( width * scale ), height: Math.round( height * scale ) };
	// Not a data: URL, which the site's Content-Security-Policy could block.
	const base64 = await page.evaluate(
		async ( { source, width, height, quality } ) => {
			const bytes = Uint8Array.from( atob( source ), ( char ) => char.charCodeAt( 0 ) );
			const bitmap = await createImageBitmap( new Blob( [ bytes ] ), {
				resizeWidth: width,
				resizeHeight: height,
				resizeQuality: 'high',
			} );
			const canvas = new OffscreenCanvas( width, height );
			canvas.getContext( '2d' )!.drawImage( bitmap, 0, 0 );
			const jpeg = await canvas.convertToBlob( { type: 'image/jpeg', quality } );
			let binary = '';
			for ( const byte of new Uint8Array( await jpeg.arrayBuffer() ) ) {
				binary += String.fromCharCode( byte );
			}
			return btoa( binary );
		},
		{
			source: Buffer.from( capture ).toString( 'base64' ),
			...size,
			quality: MODEL_JPEG_QUALITY / 100,
		}
	);
	return { buffer: Buffer.from( base64, 'base64' ), ...size };
}

/**
 * Capture a screenshot of `url` at the given viewport. Callers decide whether
 * to expose the image as base64 or a temp local file. Use
 * `jpeg` for vision-model input — full-page PNGs balloon to multi-MB and
 * trip the wpcom AI proxy's request-size limit.
 *
 * Full-page captures are clipped to {@link MAX_IMAGE_DIMENSION_PX} raw pixels
 * tall (accounting for `deviceScaleFactor`); pass `offset` in CSS pixels to
 * capture a subsequent slice of a long page. Returned metadata tells callers
 * whether the page was clipped and how much remains.
 */
export async function captureScreenshotBuffer(
	target: { url: string; signIn?: PageSignIn } | { html: string },
	viewport: { width: number; height: number },
	options: {
		fullPage: boolean;
		deviceScaleFactor?: number;
		format?: ScreenshotFormat;
		offset?: number;
		colorScheme?: ScreenshotColorScheme;
		forModel?: boolean;
		allowUrl?: ( url: string ) => boolean;
		siteCertificate?: boolean;
		// A stylesheet layered on the page before the capture.
		css?: string;
		// For a viewport capture: a selector of the element the capture starts at.
		scrollTo?: string;
	}
): Promise< ScreenshotCapture > {
	const format = options.format ?? 'png';
	const page = await openPage( target, {
		viewport,
		deviceScaleFactor: options.deviceScaleFactor,
		...screenshotPageOptions( options.colorScheme ),
		allowUrl: options.allowUrl,
		siteCertificate: options.siteCertificate,
	} );

	const pageResult = { status: pageStatus( page ), browserCheck: pageBrowserCheck( page ) };
	try {
		// Hide the WordPress admin bar and scrollbars for cleaner shots.
		await page.evaluate( () => {
			const style = document.createElement( 'style' );
			style.textContent = `
				#wpadminbar { display: none !important; }
				html { margin-top: 0 !important; }
				::-webkit-scrollbar { display: none !important; }
				html, body { scrollbar-width: none !important; }
			`;
			document.head.appendChild( style );
		} );
		if ( options.css ) {
			await page.addStyleTag( { content: options.css } );
		}
		if ( options.scrollTo ) {
			const found = await page.evaluate( ( selector ) => {
				const element = document.querySelector( selector );
				element?.scrollIntoView( { block: 'start' } );
				return Boolean( element );
			}, options.scrollTo );
			if ( ! found ) {
				throw new Error( `Nothing on the page matches the selector ${ options.scrollTo }.` );
			}
		}

		// For full-page captures, scroll through the entire document so
		// lazy-loaded images can begin loading. For viewport captures we keep
		// the page where it is and only wait on images that intersect the
		// first viewport, so above-the-fold shots stay quick on long pages.
		await page.evaluate(
			async ( { fullPage, imageSettleTimeoutMs } ) => {
				const delay = ( ms: number ) =>
					new Promise< void >( ( resolve ) => setTimeout( resolve, ms ) );
				const waitForPaint = () =>
					new Promise< void >( ( resolve ) => {
						requestAnimationFrame( () => requestAnimationFrame( () => resolve() ) );
					} );

				// Laying the page out first starts loading the fonts that injected styles use.
				document.body.getBoundingClientRect();
				await Promise.race( [ document.fonts?.ready ?? Promise.resolve(), delay( 1000 ) ] );

				if ( fullPage ) {
					const scrollHeight = Math.max(
						document.body.scrollHeight,
						document.documentElement.scrollHeight
					);
					const viewportHeight = window.innerHeight;
					for ( let y = 0; y < scrollHeight; y += viewportHeight ) {
						window.scrollTo( 0, y );
						await waitForPaint();
					}
					window.scrollTo( 0, 0 );
				}

				const pendingImages = Array.from( document.images ).filter( ( img ) => {
					if ( img.complete ) {
						return false;
					}
					if ( fullPage ) {
						return true;
					}
					const rect = img.getBoundingClientRect();
					return rect.bottom > 0 && rect.top < window.innerHeight;
				} );
				const timeout = delay( imageSettleTimeoutMs );
				const allImages = Promise.all(
					pendingImages.map(
						( img ) =>
							new Promise< void >( ( resolve ) => {
								img.addEventListener( 'load', () => resolve(), { once: true } );
								img.addEventListener( 'error', () => resolve(), { once: true } );
							} )
					)
				);
				await Promise.race( [ allImages, timeout ] );
			},
			{ fullPage: options.fullPage, imageSettleTimeoutMs: IMAGE_SETTLE_TIMEOUT_MS }
		);

		const dpr = options.deviceScaleFactor ?? 1;
		const maxCssHeight = Math.floor( MAX_IMAGE_DIMENSION_PX / dpr );
		const formatOptions =
			format === 'jpeg'
				? { type: 'jpeg' as const, quality: MODEL_JPEG_QUALITY }
				: { type: 'png' as const };

		if ( ! options.fullPage ) {
			const contentHeight = await page.evaluate( () =>
				Math.ceil(
					Array.from( document.body.querySelectorAll( '*' ) ).reduce( ( bottom, element ) => {
						const rect = element.getBoundingClientRect();
						return rect.width > 0 && rect.height > 0
							? Math.max( bottom, rect.bottom + window.scrollY )
							: bottom;
					}, 0 )
				)
			);
			const buffer = await page.screenshot( { ...formatOptions } );
			return {
				buffer,
				modelImage: options.forModel
					? await scaleForModel( page, buffer, viewport.width * dpr, viewport.height * dpr )
					: undefined,
				documentHeight: viewport.height,
				contentHeight,
				capturedHeight: viewport.height,
				offset: 0,
				clipped: false,
				...pageResult,
			};
		}

		const documentHeight = await page.evaluate( () =>
			Math.max( document.body.scrollHeight, document.documentElement.scrollHeight )
		);
		const offset = Math.max( 0, Math.floor( options.offset ?? 0 ) );
		if ( offset >= documentHeight ) {
			throw new Error(
				`offset ${ offset } exceeds document height ${ documentHeight }; nothing to capture.`
			);
		}
		const remaining = documentHeight - offset;
		const capturedHeight = Math.min( remaining, maxCssHeight );
		// `fullPage: true` is required alongside `clip` so Playwright renders
		// the entire document and crops to the requested region. Without it,
		// the "resulting image" is the viewport and any clip.y beyond the
		// viewport height fails with "Clipped area is either empty or outside
		// the resulting image".
		const buffer = await page.screenshot( {
			...formatOptions,
			fullPage: true,
			clip: { x: 0, y: offset, width: viewport.width, height: capturedHeight },
		} );
		return {
			buffer,
			modelImage: options.forModel
				? await scaleForModel( page, buffer, viewport.width * dpr, capturedHeight * dpr )
				: undefined,
			documentHeight,
			contentHeight: documentHeight,
			capturedHeight,
			offset,
			clipped: offset + capturedHeight < documentHeight,
			...pageResult,
		};
	} finally {
		await page.close();
	}
}

// The host's folder for images, or a temporary one when it has none or it fails.
async function imagesDirectory( host: StudioAgentHost ): Promise< string > {
	try {
		const directory = await host.imagesDirectory?.();
		if ( directory ) {
			await mkdir( directory, { recursive: true } );
			return directory;
		}
	} catch ( error ) {
		// Files in the temporary folder are purged by the OS, so persisted artifacts
		// eventually show as unavailable and this line is the only clue why.
		console.warn( '[screenshots] falling back to a temporary directory:', error );
	}
	return mkdtemp( path.join( os.tmpdir(), 'studio-screenshot-' ) );
}

export async function saveScreenshotFile(
	host: StudioAgentHost,
	buffer: Uint8Array,
	options: { viewportType: string; format?: ScreenshotFormat; colorScheme?: ScreenshotColorScheme }
): Promise< {
	path: string;
	fileUrl: string;
	name: string;
	mimeType: 'image/png' | 'image/jpeg';
} > {
	const format = options.format ?? 'png';
	const extension = format === 'jpeg' ? 'jpg' : 'png';
	const mimeType = format === 'jpeg' ? 'image/jpeg' : 'image/png';
	const colorSchemeSuffix = options.colorScheme ? `-${ options.colorScheme }` : '';
	// The directory can be shared by every capture in a session, so the file
	// name carries a random suffix to keep earlier captures addressable.
	const name = `screenshot-${ options.viewportType }${ colorSchemeSuffix }-${ crypto
		.randomUUID()
		.slice( 0, 8 ) }.${ extension }`;
	const file = path.join( await imagesDirectory( host ), name );
	await writeFile( file, buffer );
	return { path: file, fileUrl: pathToFileURL( file ).href, name, mimeType };
}
