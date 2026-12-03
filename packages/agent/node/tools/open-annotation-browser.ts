import { Type } from 'typebox';
import { annotateInBrowser } from '@studio/agent/node/inspector/inspector-inject';
import { sitePageUrl } from '@studio/agent/node/page-urls';
import { formatVisualAnnotationsPrompt } from '@studio/agent/protocol/visual-annotations';
import { defineTool, LOCAL_CHANGE } from './define-tool';
import { failsAs, textResult } from './utils';

export const openAnnotationBrowserTool = defineTool(
	'open_annotation_browser',
	'Opens a headed browser on a running local site for the user to annotate, and waits until they are done. ' +
		'The user clicks elements, leaves a note on each (text, pasted images), then clicks "Send" in the bar at the bottom, which closes the browser. ' +
		'Returns the annotations like the ones sent from the Studio preview, with their images attached.',
	{
		nameOrPath: Type.String( { description: 'The site name or file system path.' } ),
		page: Type.Optional(
			Type.String( {
				description: 'The page to open first, as a path such as "/about". Defaults to "/".',
			} )
		),
		// `0` would never time out. 120 minutes is generous for any annotation session.
		timeoutMinutes: Type.Optional(
			Type.Integer( {
				minimum: 1,
				maximum: 120,
				description: 'How long to wait for the user to click "Send", in minutes. Defaults to 30.',
			} )
		),
	},
	( args, context ) =>
		failsAs( 'Annotation browser', async () => {
			const site = await context.host.sites.resolve( args.nameOrPath );
			const url = sitePageUrl( site.url, args.page );
			context.onProgress( `Opening annotation browser at ${ url }…` );
			const notes = await annotateInBrowser( url, ( args.timeoutMinutes ?? 30 ) * 60 * 1000, {
				signal: context.signal,
				siteCertificate: true,
			} );
			if ( ! notes ) {
				return textResult( 'The user closed the annotation browser without sending annotations.' );
			}
			context.onProgress( `Received ${ notes.length } annotation(s)` );
			const images = notes.flatMap( ( note ) => note.images );
			return {
				content: [
					{ type: 'text' as const, text: formatVisualAnnotationsPrompt( notes, images ) },
					...images.map( ( image ) => ( {
						type: 'image' as const,
						data: image.dataBase64,
						mimeType: image.mimeType,
					} ) ),
				],
			};
		} ),
	{ annotations: LOCAL_CHANGE }
);
