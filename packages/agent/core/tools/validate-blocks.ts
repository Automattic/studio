import { Type } from 'typebox';
import { reviewBlockMarkup } from '@studio/agent/core/block-markup';
import { toText } from '@studio/agent/core/bytes';
import { openSite } from '@studio/agent/core/site-access';
import { defineTool, LOCAL_OVERWRITE } from './define-tool';
import { textResult } from './utils';

export const validateBlocksTool = defineTool(
	'validate_blocks',
	'Check agent-authored block markup on a running site with the theme and plugins active. Checks the core/html policy first, then checks serialization in the real editor. Only new or changed top-level blocks are checked when previousContent is supplied. Text-preserving fixes are written to filePath, or returned as replacement markup for inline content, with a diff for CSS review. Fixes that would drop visible text are reported but not applied.',
	{
		nameOrPath: Type.String( { description: 'The running site name or path' } ),
		filePath: Type.Optional(
			Type.String( {
				description: 'Agent-authored block markup file, absolute or relative to the site root',
			} )
		),
		content: Type.Optional(
			Type.String( { description: 'Inline block markup, instead of filePath' } )
		),
		previousContent: Type.Optional(
			Type.String( {
				description:
					'Full markup before your edit. Supply this when editing existing content; omit it for new markup.',
			} )
		),
	},
	async ( args, context ) => {
		const site = await openSite( context, args.nameOrPath );
		const file = args.filePath ? site.resolve( args.filePath ) : undefined;
		const content = file ? toText( await site.files.read( file ) ) : args.content;
		if ( content === undefined ) {
			throw new Error( 'Either content or filePath must be provided.' );
		}
		const label = args.filePath || 'inline content';
		context.onProgress( `Checking block markup in ${ label }…` );
		const review = await reviewBlockMarkup( site, label, content, args.previousContent, {
			applyFix: Boolean( file ),
			reportSuccess: true,
		} );
		if ( review.content !== content ) {
			if ( file ) {
				await site.files.write( file, review.content );
			} else {
				const fence = '`'.repeat(
					Math.max(
						3,
						...Array.from( review.content.matchAll( /`+/g ), ( match ) => match[ 0 ].length + 1 )
					)
				);
				review.notes.push(
					`Fixed block content:\n${ fence }html\n${ review.content }\n${ fence }`
				);
			}
		}
		return textResult( review.notes.join( '\n\n' ) );
	},
	{
		annotations: LOCAL_OVERWRITE,
		promptSnippet:
			'Explicitly check block markup you wrote outside the WordPress Studio file tools: after writing a live theme file, or before an import that `wp_cli post create/update` does not do, since those two check the content they save. Pass filePath to apply text-preserving fixes with a CSS-review diff, or pass inline content to get replacement markup. For edits, pass previousContent so existing blocks are left alone. Rewrite any reported core/html policy violations or blocks that cannot be fixed without losing text.',
	}
);
