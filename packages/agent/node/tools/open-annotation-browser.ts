import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { annotateInBrowser } from '@studio/agent/node/inspector/inspector-inject';
import { chatMediaContext } from '@studio/agent/core/chat-media';
import { checkPageUrl, isStudioSiteUrl } from '@studio/agent/core/page-urls';
import { formatVisualAnnotationsPrompt } from '@studio/agent/protocol/visual-annotations';
import { defineTool, LOCAL_CHANGE } from '@studio/agent/core/tools/define-tool';
import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

export const openAnnotationBrowserTool = defineTool(
	'open_annotation_browser',
	'Opens a headed browser on a site for the user to annotate, and waits until they are done. ' +
		'The user clicks elements, leaves a note on each (text, pasted images), then clicks "Send" in the bar at the bottom, which closes the browser. ' +
		'Returns the annotations like the ones sent from the Studio preview, with their images attached.',
	{
		url: Type.String( { description: 'The site URL to open (e.g., "http://localhost:8881")' } ),
		// `0` would never time out. 120 minutes is generous for any annotation session.
		timeoutMinutes: Type.Optional(
			Type.Integer( {
				minimum: 1,
				maximum: 120,
				description: 'How long to wait for the user to click "Send", in minutes. Defaults to 30.',
			} )
		),
	},
	async ( args, context ) => {
		try {
			await checkPageUrl( args.url, context.host, context.liveSite?.url );
			context.onProgress( `Opening annotation browser at ${ args.url }…` );
			const notes = await annotateInBrowser( args.url, ( args.timeoutMinutes ?? 30 ) * 60 * 1000, {
				siteCertificate: await isStudioSiteUrl( args.url, context.host ),
			} );
			if ( ! notes ) {
				return textResult( 'The user closed the annotation browser without sending annotations.' );
			}
			context.onProgress( `Received ${ notes.length } annotation(s)` );
			const images = notes.flatMap( ( note ) => note.images );
			let media = '';
			if ( images.length ) {
				// The annotation browser can also open an unrelated public page.
				const sites = context.liveSite ? [ context.liveSite ] : await context.host.sites.all();
				const origin = new URL( args.url ).origin;
				const site = sites.find(
					( candidate ) =>
						URL.canParse( candidate.url ) && new URL( candidate.url ).origin === origin
				);
				// A session can span redirects, navigations and calls after a timeout.
				const attached = notes.flatMap( ( note ) =>
					note.url && URL.canParse( note.url ) && new URL( note.url ).origin === origin
						? note.images
						: []
				);
				media = await chatMediaContext( context, site, images, new Set( attached ) );
			}
			return {
				content: [
					{ type: 'text' as const, text: formatVisualAnnotationsPrompt( notes, images ) + media },
					...images.map( ( image ) => ( {
						type: 'image' as const,
						data: image.dataBase64,
						mimeType: image.mimeType,
					} ) ),
				],
			};
		} catch ( error ) {
			throw new ToolError(
				`Annotation browser: ${ error instanceof Error ? error.message : String( error ) }`,
				error
			);
		}
	},
	{ title: () => __( 'Open the annotation browser' ), annotations: LOCAL_CHANGE }
);
