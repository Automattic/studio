import { readFile, writeFile } from 'fs/promises';
import path from 'path';
import { Type } from 'typebox';
import {
	blockEditorOf,
	sitePresetValues,
	validateBlockMarkup,
} from '@studio/agent/node/block-validation-gate';
import { validateBlocks } from '@studio/agent/node/block-editor';
import {
	blockShape,
	convertWithBlocksEngine,
	installSupportStylesheets,
	writeRefusal,
} from '@studio/agent/node/html-to-blocks';
import { readPosts } from '@studio/agent/node/post-content-check';
import { saveMarkup } from '@studio/agent/node/site-markup';
import { defineTool, LOCAL_CHANGE } from '@studio/agent/core/tools/define-tool';
import { textResult } from '@studio/agent/core/tools/utils';
import { failsAs } from '@studio/agent/node/wp-eval';

export const convertToBlocksTool = defineTool(
	'convert_to_blocks',
	"Saves the HTML in a block markup file or a post as the editable blocks the block editor makes from it, with Blocks Engine, keeping as written each block it already has that no HTML element wraps. It runs in the site's WordPress, styled by the active theme's stylesheets, saves the result, and adds the support stylesheets the conversion returns to the active theme. It saves nothing when the page would lose text, an image or a block, and lists what would be lost, and leaves as it is content that holds only blocks, as Studio converts a template, part or post when it is saved.",
	{
		nameOrPath: Type.String( { description: 'The site name or file system path to the site' } ),
		file: Type.Optional(
			Type.String( {
				description:
					'Absolute path of a block markup (.html) file in the site, such as a theme template or template part',
			} )
		),
		postId: Type.Optional(
			Type.Number( { description: 'ID of the post whose content to convert' } )
		),
	},
	async ( args, { host, onProgress } ) => {
		const site = await host.sites.resolve( args.nameOrPath );
		if ( ( args.file === undefined ) === ( args.postId === undefined ) ) {
			throw new Error( 'Pass either file or postId.' );
		}
		const file = args.file && path.resolve( args.file );
		if ( file ) {
			if (
				! file.startsWith( path.resolve( site.path ) + path.sep ) ||
				! file.endsWith( '.html' )
			) {
				throw new Error( `${ file } is not a .html file in ${ site.path }.` );
			}
			const refusal = await writeRefusal( host, file );
			if ( refusal ) {
				throw new Error( refusal );
			}
		}

		const label = file ? path.relative( site.path, file ) : `post ${ args.postId }`;
		const markup = file
			? await readFile( file, 'utf8' )
			: ( await readPosts( site.path, [ String( args.postId ) ] ) )[ 0 ]?.content;
		if ( markup === undefined ) {
			throw new Error( `${ site.name } has no post ${ args.postId }.` );
		}
		// What Studio converts as each is saved (convertLooseHtml()) is blocks already.
		const shape = blockShape( markup );
		if ( ! shape.looseHtml && ! shape.leftOpen ) {
			return textResult(
				`${ label } is unchanged: it holds only blocks, with no HTML outside them, as Studio converts the HTML outside blocks in a template, part or post when it is saved, and the next call's result reports it.`
			);
		}
		const conversion = await convertWithBlocksEngine( host, site, markup, onProgress );
		const { engine } = conversion;
		if ( conversion.loss ) {
			return textResult(
				`${ label } is unchanged: converted, the page (do_blocks()) would lose ${ conversion.loss }.\n${ engine }`
			);
		}

		const themeRefusal = conversion.stylesheets.length
			? await writeRefusal( host, path.join( conversion.stylesheetDirectory, 'functions.php' ) )
			: undefined;
		if ( themeRefusal ) {
			throw new Error( themeRefusal );
		}

		onProgress( 'Validating blocks' );
		const siteUrl = site.url;
		const editor = blockEditorOf( { file } );
		const before = await validateBlocks( conversion.original, siteUrl, editor );
		const validation = await validateBlockMarkup(
			conversion.serialized,
			label,
			siteUrl,
			await sitePresetValues( host, site.path ),
			editor
		);
		const content = validation.fixedContent ?? conversion.serialized;

		if ( file ) {
			await writeFile( file, content );
		} else {
			await failsAs( `Saving post ${ args.postId } failed`, () =>
				saveMarkup( host, site.path, [ { item: { post: args.postId, content }, content } ] )
			);
		}
		const stylesheets = await installSupportStylesheets(
			conversion.stylesheetDirectory,
			conversion.stylesheets,
			file ? path.relative( site.path, file ) : `post ${ args.postId }`
		);

		return textResult(
			[
				`Saved ${ label } as blocks.`,
				engine,
				before.error
					? undefined
					: `Before: ${ before.invalidBlocks }/${ before.totalBlocks } blocks invalid, ${
							before.results.filter( ( result ) => result.blockName === 'core/freeform' ).length
					  } Classic.`,
				`After: ${ validation.summary }`,
				validation.problem,
				stylesheets.length
					? `Support stylesheets in ${ conversion.stylesheetDirectory }: ${ stylesheets.join(
							', '
					  ) }`
					: undefined,
			]
				.filter( Boolean )
				.join( '\n' )
		);
	},
	{ annotations: LOCAL_CHANGE }
);
