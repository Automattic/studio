import { readFile, writeFile } from 'fs/promises';
import path from 'path';
import { Type } from 'typebox';
import {
	blockEditorOf,
	sitePresetValues,
	validateBlockMarkup,
} from '@studio/agent/node/block-validation-gate';
import { validateBlocks } from '@studio/agent/node/block-validator';
import {
	convertWithBlocksEngine,
	installSupportStylesheets,
	writeRefusal,
} from '@studio/agent/node/html-to-blocks';
import { saveMarkup } from '@studio/agent/node/site-markup';
import { defineTool, LOCAL_CHANGE } from '@studio/agent/node/tools/define-tool';
import { failsAs, textResult } from '@studio/agent/node/tools/utils';

export const convertToBlocksTool = defineTool(
	'convert_to_blocks',
	"Saves the HTML in a block markup file or a post as the editable blocks the block editor makes from it, with Blocks Engine, keeping as written each block it already has that no HTML element wraps: write a page, template or template part as HTML, and this makes it blocks. It runs in the site's WordPress, styled by the active theme's stylesheets, saves the result, and adds the support stylesheets the conversion returns to the active theme. It saves nothing when the page would lose text, an image or a block, and lists what would be lost.",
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

		const conversion = await convertWithBlocksEngine(
			host,
			site,
			file ? { content: await readFile( file, 'utf8' ) } : { postId: args.postId! },
			onProgress
		);
		const label = file ? path.relative( site.path, file ) : `post ${ args.postId }`;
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
			conversion.stylesheets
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
