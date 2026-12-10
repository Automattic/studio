import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { __ } from '@wordpress/i18n';
import { openSiteOf, runSiteWpCli, type SiteAccess } from '../site-access';
import { Type } from 'typebox';
import {
	composeImagePrompt,
	IMAGE_ASPECT_RATIOS,
	IMAGE_STYLES,
} from '@studio/agent/node/image-generation';
import { defineTool, REMOTE_CHANGE } from './define-tool';
import { textResult, wpEval } from './utils';
import type { StudioToolDefinition } from './define-tool';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';
import type { GenerateImageResult } from '@studio/providers';

const MAX_IMAGES_PER_CALL = 20;

// Exported for tests. Generated files are jailed to the sites root, which a
// relative path is resolved from as the pi Write tool does, and to the folders
// of the user's Studio sites, which a site created in a folder of its own is in.
export function resolveImageFilePath(
	sitesRoot: string,
	siteFolders: string[],
	filePath: string
): string {
	const resolved = path.resolve( sitesRoot, filePath );
	const inside = ( folder: string ) => resolved.startsWith( path.resolve( folder ) + path.sep );
	if ( resolved !== sitesRoot && ! inside( sitesRoot ) && ! siteFolders.some( inside ) ) {
		throw new Error(
			`Image path must be inside the Studio sites directory (${ sitesRoot }) or a Studio site's folder: ${ filePath }`
		);
	}
	return resolved;
}

// The site whose folder holds every one of `filePaths`.
function siteContaining( sites: HostSite[], filePaths: string[] ): HostSite | undefined {
	return sites.find( ( candidate ) =>
		filePaths.every( ( filePath ) =>
			filePath.startsWith( path.resolve( candidate.path ) + path.sep )
		)
	);
}

async function findSiteContaining(
	host: StudioAgentHost,
	filePaths: string[]
): Promise< HostSite > {
	const site = siteContaining( await host.sites.all(), filePaths );
	if ( ! site ) {
		throw new Error( 'Images under wp-content/uploads must all be inside one Studio site.' );
	}
	return site;
}

interface Attachment {
	id: number;
	file: string;
	url: string;
}

// The JSON `wp eval` printed on its last line.
const lastLineJson = < T >( output: string ): T => JSON.parse( output.trim().split( '\n' ).pop()! );

// Media-library images get their attachment before they are generated, so the
// result can give their IDs and URLs right away.
const RESERVE_ATTACHMENTS = `$upload = wp_upload_dir();
$reserved = array();
foreach ( $data as $name ) {
	$filename = wp_unique_filename( $upload['path'], $name );
	$id = wp_insert_attachment( array( 'guid' => $upload['url'] . '/' . $filename, 'post_mime_type' => wp_check_filetype( $filename )['type'] ?: 'image/webp', 'post_title' => pathinfo( $filename, PATHINFO_FILENAME ), 'post_content' => '', 'post_status' => 'inherit' ), $upload['path'] . '/' . $filename );
	$reserved[] = array( 'id' => $id, 'file' => substr( $upload['path'], strlen( ABSPATH ) ) . '/' . $filename, 'url' => wp_get_attachment_url( $id ) );
}
echo wp_json_encode( $reserved );`;

/**
 * The image model delivers WebPs. An image whose path names another format,
 * such as a.jpg, is saved in it by WordPress's image editor, which takes the
 * type from the extension (WP_Image_Editor::get_output_format()), where
 * wp_image_editor_supports() says it saves the type wp_check_filetype()
 * gives the extension (wp-includes/media.php). The WebP is removed either way; an image WordPress
 * cannot save gets WordPress's reason.
 */
const CONVERT_IMAGES = `require_once ABSPATH . 'wp-admin/includes/image.php';
$errors = array();
foreach ( $data as $image ) {
	$type = wp_check_filetype( $image['to'] )['type'];
	$editor = wp_get_image_editor( $image['from'] );
	if ( ! $type || ! wp_image_editor_supports( array( 'mime_type' => $type ) ) ) {
		$errors[ $image['to'] ] = "WordPress's image editor does not save ." . pathinfo( $image['to'], PATHINFO_EXTENSION ) . ' files (wp_image_editor_supports())';
	} elseif ( is_wp_error( $editor ) ) {
		$errors[ $image['to'] ] = $editor->get_error_message();
	} else {
		$saved = $editor->save( $image['to'] );
		$errors[ $image['to'] ] = is_wp_error( $saved ) ? $saved->get_error_message() : '';
	}
	wp_delete_file( $image['from'] );
}
echo wp_json_encode( (object) $errors );`;

// Each converted image's path, with '' once saved or WordPress's reason not.
async function convertImages(
	host: StudioAgentHost,
	site: HostSite,
	conversions: { from: string; to: string }[]
): Promise< Record< string, string > > {
	return lastLineJson( await wpEval( host, site, CONVERT_IMAGES, conversions ) );
}

const FINALIZE_ATTACHMENTS = `require_once ABSPATH . 'wp-admin/includes/image.php';
foreach ( $data['ready'] as $id ) {
	wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, get_attached_file( $id ) ) );
}
foreach ( $data['failed'] as $id ) {
	wp_delete_attachment( $id, true );
}`;

export const generateImagesTool = defineTool(
	'generate_images',
	"Generate AI images from text specs and write them to files inside a site. An image written under the site's wp-content/uploads/ is added to its media library; any other image, such as theme imagery in a theme's assets/images, stays where it is written. " +
		'Batch every image a page or site needs into as few calls as possible; each call accepts up to ' +
		`${ MAX_IMAGES_PER_CALL } images and generates them concurrently. ` +
		"The call returns at once with each image's path, and for the media library its attachment ID and URL, while the images are generated in the background: the tools that render the site wait for them, and any that failed is reported with a later tool result. " +
		'Failures are reported per image: a safety-filtered image should be retried once with a rewritten subject; other failures should lead you to adapt the layout rather than leave a broken image reference.',
	{
		images: Type.Array(
			Type.Object( {
				path: Type.String( {
					description:
						"Absolute file path to write the generated image to, inside the Studio sites directory. Its extension picks the format: .webp as generated, or another WordPress's image editor saves, such as .jpg or .png. Under a site's wp-content/uploads/, the image is imported into the media library: the file moves to the uploads folder WordPress picks, and the result gives that path, its attachment ID and its URL. Anywhere else, such as a theme's assets/images, the file stays at this path.",
				} ),
				subject: Type.String( {
					description:
						'What the image shows and from what point of view (composition, framing, vantage, mood). 1-3 sentences, of the scene alone: the page carries the words, and imageGrade the treatment all images share.',
				} ),
				pageContext: Type.Optional(
					Type.String( {
						description:
							'Where and how the image is used, in pictorial slot language (e.g. "full-frame editorial photograph with the left third kept as open, low-detail negative space"), not layout words such as "hero" or "headline", which get drawn. Steers mood and composition; it is not drawn. Write in English.',
					} )
				),
				style: Type.Optional(
					Type.Enum( Object.fromEntries( IMAGE_STYLES.map( ( style ) => [ style, style ] ) ), {
						description: 'Rendering style. Defaults to photorealistic.',
					} )
				),
				aspectRatio: Type.Optional(
					Type.Enum(
						Object.fromEntries( IMAGE_ASPECT_RATIOS.map( ( ratio ) => [ ratio, ratio ] ) ),
						{
							description:
								'Canvas shape, matched to the layout slot: images in one row or grid share a ratio, and full-bleed backgrounds are landscape or ultrawide. Defaults to landscape.',
						}
					)
				),
			} ),
			{ minItems: 1, maxItems: MAX_IMAGES_PER_CALL }
		),
		siteContext: Type.Optional(
			Type.String( {
				description:
					"One sentence of subject matter steering shared by all images (e.g. 'A neighborhood bakery selling sourdough and pastries.'). Studio leaves the site's name out of the prompt, since the image model paints a name it is given in as a fake wordmark.",
			} )
		),
		imageGrade: Type.Optional(
			Type.String( {
				description:
					'One site-wide photographic treatment applied to every image so they read as one series (e.g. "warm natural window light, soft muted color"). Keep it identical across calls for the same site.',
			} )
		),
	},
	async ( args, { host } ) => {
		const generateImages = await host.imageGenerator?.();
		if ( ! generateImages ) {
			throw new Error(
				"Image generation is off in this session. Build the site's imagery from type, color and shape."
			);
		}
		const uploadsDirectory = path.sep + path.join( 'wp-content', 'uploads' ) + path.sep;
		const isWebp = ( file: string ) => path.extname( file ).toLowerCase() === '.webp';

		const siteFolders = ( await host.sites.all() ).map( ( site ) => site.path );
		const targets = args.images.map( ( image ) => ( {
			...image,
			resolvedPath: resolveImageFilePath( host.sitesRoot, siteFolders, image.path ),
		} ) );
		const libraryTargets = targets.filter( ( target ) =>
			target.resolvedPath.includes( uploadsDirectory )
		);
		const site = libraryTargets.length
			? await findSiteContaining(
					host,
					libraryTargets.map( ( target ) => target.resolvedPath )
			  )
			: undefined;
		const attachments = new Map< string, Attachment >();
		if ( site ) {
			const reserved = lastLineJson< Attachment[] >(
				await wpEval(
					host,
					site,
					RESERVE_ATTACHMENTS,
					libraryTargets.map( ( target ) => path.basename( target.resolvedPath ) )
				)
			);
			libraryTargets.forEach( ( target, index ) =>
				attachments.set( target.resolvedPath, {
					...reserved[ index ],
					file: path.join( site.path, reserved[ index ].file ),
				} )
			);
		}

		// The site the images are for, wherever in it they are written.
		const forSite =
			site ??
			siteContaining(
				await host.sites.all(),
				targets.map( ( target ) => target.resolvedPath )
			);
		const siteName = forSite?.name;
		const requests = targets.map( ( image ) => ( {
			prompt: composeImagePrompt( image, {
				siteContext: args.siteContext,
				imageGrade: args.imageGrade,
				siteName,
			} ),
			aspectRatio: image.aspectRatio,
		} ) );

		// Where each image is written: its attachment's file, or its path.
		const fileOf = ( target: ( typeof targets )[ number ] ) =>
			attachments.get( target.resolvedPath )?.file ?? target.resolvedPath;
		// Each image as the markup was told to use it: where its attachment
		// went, which WordPress names apart from a file already there.
		const named = ( target: ( typeof targets )[ number ] ) => {
			const attachment = attachments.get( target.resolvedPath );
			return attachment
				? `${ attachment.file }, attachment ID ${ attachment.id }, URL ${ attachment.url }`
				: target.path;
		};

		const generation = generateImages( requests )
			.catch( ( error ): GenerateImageResult[] =>
				requests.map( () => ( { ok: false, error: String( error ) } ) )
			)
			.then( async ( results ) => {
				const failures: string[] = [];
				const conversions: { from: string; to: string }[] = [];
				await Promise.all(
					results.map( async ( result, index ) => {
						const target = targets[ index ];
						if ( ! result.ok || ! result.bytes ) {
							const hint = result.filtered
								? ' (safety filter — rewrite the subject in plain, everyday terms and call generate_images again for this image)'
								: '';
							failures.push( `FAILED ${ named( target ) }: ${ result.error }${ hint }` );
							return;
						}
						const file = fileOf( target );
						if ( isWebp( file ) ) {
							await mkdir( path.dirname( file ), { recursive: true } );
							await writeFile( file, result.bytes );
							return;
						}
						if ( ! forSite ) {
							const error = 'it is in no Studio site whose WordPress could save it';
							results[ index ] = { ok: false, error };
							failures.push( `FAILED ${ named( target ) }: ${ error }` );
							return;
						}
						const webp = path.join( path.dirname( file ), `.${ path.basename( file ) }.webp` );
						await mkdir( path.dirname( webp ), { recursive: true } );
						await writeFile( webp, result.bytes );
						conversions.push( { from: webp, to: file } );
					} )
				);
				if ( forSite && conversions.length ) {
					const errors = await convertImages( host, forSite, conversions );
					for ( const { to } of conversions ) {
						if ( errors[ to ] === '' ) {
							continue;
						}
						const index = targets.findIndex( ( target ) => fileOf( target ) === to );
						const error = errors[ to ] ?? 'WordPress did not save it';
						results[ index ] = { ok: false, error };
						failures.push( `FAILED ${ named( targets[ index ] ) }: ${ error }` );
					}
				}
				if ( site ) {
					const ids = ( ok: boolean ) =>
						libraryTargets
							.filter( ( target ) => results[ targets.indexOf( target ) ].ok === ok )
							.map( ( target ) => attachments.get( target.resolvedPath )!.id );
					await wpEval( host, site, FINALIZE_ATTACHMENTS, {
						ready: ids( true ),
						failed: ids( false ),
					} );
				}
				return failures.length
					? `These images failed, and any attachment reserved for them was removed. Drop them from the markup or generate them again:\n${ failures.join(
							'\n'
					  ) }`
					: undefined;
			} );

		return {
			...textResult(
				[
					`Generating ${ targets.length } image${
						targets.length === 1 ? '' : 's'
					} in the background. Use them in the markup now:`,
					...targets.map( ( target ) => `- ${ named( target ) }` ),
				].join( '\n' )
			),
			pending: generation,
			// As paths in the site, which its absolute paths contain too.
			pendingFiles: targets
				.map( fileOf )
				.map( ( file ) =>
					forSite ? path.relative( path.resolve( forSite.path ), file ) : file
				),
			pendingFolder: forSite?.path,
		};
	},
	{
		annotations: REMOTE_CHANGE,
		forHost: ( options ): StudioToolDefinition | undefined =>
			options.imageGeneration ? generateImagesTool : undefined,
	}
);

interface Attachment {
	id: number;
	file: string;
	url: string;
}

// Runs `php` through WP-CLI with `data` decoded into `$data`.
function evalWithData( site: SiteAccess, php: string, data: unknown ): Promise< string > {
	const encoded = Buffer.from( JSON.stringify( data ) ).toString( 'base64' );
	return runSiteWpCli( site, [
		'eval',
		`$data = json_decode( base64_decode( '${ encoded }' ), true );\n${ php }`,
	] );
}

// Media-library images get their attachment before they are generated, so the
// result can give their IDs and URLs right away.
const LIVE_RESERVE_ATTACHMENTS = `$upload = wp_upload_dir();
$reserved = array();
foreach ( $data as $name ) {
	$filename = wp_unique_filename( $upload['path'], $name );
	$id = wp_insert_attachment( array( 'guid' => $upload['url'] . '/' . $filename, 'post_mime_type' => 'image/webp', 'post_title' => pathinfo( $filename, PATHINFO_FILENAME ), 'post_content' => '', 'post_status' => 'inherit' ), $upload['path'] . '/' . $filename );
	$reserved[] = array( 'id' => $id, 'file' => substr( $upload['path'], strlen( ABSPATH ) ) . '/' . $filename, 'url' => wp_get_attachment_url( $id ) );
}
echo wp_json_encode( $reserved );`;

const LIVE_FINALIZE_ATTACHMENTS = `require_once ABSPATH . 'wp-admin/includes/image.php';
foreach ( $data['ready'] as $id ) {
	wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, get_attached_file( $id ) ) );
}
foreach ( $data['failed'] as $id ) {
	wp_delete_attachment( $id, true );
}`;

const LOCAL_PATH =
	'Absolute file path to write the generated WebP to. Must be inside the Studio sites directory and end in .webp.';

const LIVE_PATH =
	"File path on the site's server to write the generated WebP to, absolute or from the site's folder. Must end in .webp.";

// `live` words the paths for a live site, whose images and attachments are on its server.
export const createGenerateImagesTool = ( live?: boolean ) =>
	defineTool(
		'generate_images',
		"Generate AI images (WebP) from text specs and write them to files inside a site. An image written under the site's wp-content/uploads/ is added to its media library; any other image, such as theme imagery in a theme's assets/images, stays where it is written. " +
			'Load the `imagery` skill FIRST — it defines how to write subjects and page context, which aspect ratio fits which layout slot, and where generated images go (theme assets or the media library). ' +
			'Batch every image a page or site needs into as few calls as possible; each call accepts up to ' +
			`${ MAX_IMAGES_PER_CALL } images and generates them concurrently. ` +
			"The call returns at once with each image's path, and for the media library its attachment ID and URL, while the images are generated in the background: the tools that render the site wait for them, and any that failed is reported with a later tool result. " +
			'Failures are reported per image: a safety-filtered image should be retried once with a rewritten subject; other failures should lead you to adapt the layout rather than leave a broken image reference.',
		{
			images: Type.Array(
				Type.Object( {
					path: Type.String( {
						description: `${
							live ? LIVE_PATH : LOCAL_PATH
						} Under a site's wp-content/uploads/, the image is imported into the media library: the file moves to the uploads folder WordPress picks, and the result gives that path, its attachment ID and its URL. Anywhere else, such as a theme's assets/images, the file stays at this path.`,
					} ),
					subject: Type.String( {
						description:
							'What the image shows and from what point of view (composition, framing, vantage, mood). 1-3 sentences. Never ask for rendered text, and never restate the site-wide imageGrade here.',
					} ),
					pageContext: Type.Optional(
						Type.String( {
							description:
								'Where and how the image is used, in pictorial slot language (e.g. "full-frame editorial photograph with the left third kept as open, low-detail negative space"). Steers mood and composition; it is not drawn. Write in English.',
						} )
					),
					style: Type.Optional(
						Type.Enum( Object.fromEntries( IMAGE_STYLES.map( ( style ) => [ style, style ] ) ), {
							description: 'Rendering style. Defaults to photorealistic.',
						} )
					),
					aspectRatio: Type.Optional(
						Type.Enum(
							Object.fromEntries( IMAGE_ASPECT_RATIOS.map( ( ratio ) => [ ratio, ratio ] ) ),
							{
								description:
									'Canvas shape, matched to the layout slot (see the imagery skill). Defaults to landscape.',
							}
						)
					),
				} ),
				{ minItems: 1, maxItems: MAX_IMAGES_PER_CALL }
			),
			siteContext: Type.Optional(
				Type.String( {
					description:
						"One sentence of subject matter steering shared by all images (e.g. 'A neighborhood bakery selling sourdough and pastries.'). NEVER include the site or business name — a name in the prompt is what painted-in fake wordmarks stand in for.",
				} )
			),
			imageGrade: Type.Optional(
				Type.String( {
					description:
						'One site-wide photographic treatment applied to every image so they read as one series (e.g. "warm natural window light, soft muted color"). Keep it identical across calls for the same site.',
				} )
			),
		},
		async ( args, context ) => {
			const generateImages = await context.host.imageGenerator?.();
			if ( ! generateImages ) {
				throw new Error(
					'Image generation is not available in this session. Build the site without generated imagery.'
				);
			}
			const files = args.images.map( ( image ) =>
				context.liveSite
					? image.path
					: resolveImageFilePath( context.host.sitesRoot, [], image.path )
			);
			const site = await openSiteOf( context, files );
			const targets = args.images.map( ( image, index ) => {
				if ( ! /\.webp$/i.test( image.path ) ) {
					throw new Error( `Image path must end in .webp: ${ image.path }` );
				}
				return { ...image, resolvedPath: site.resolve( files[ index ] ) };
			} );
			const libraryTargets = targets.filter( ( target ) =>
				target.resolvedPath.replace( /\\/g, '/' ).includes( '/wp-content/uploads/' )
			);
			const attachments = new Map< string, Attachment >();
			if ( libraryTargets.length ) {
				const output = await evalWithData(
					site,
					LIVE_RESERVE_ATTACHMENTS,
					libraryTargets.map( ( target ) => path.basename( target.resolvedPath ) )
				);
				const reserved: Attachment[] = JSON.parse( output.trim().split( '\n' ).pop() ?? '[]' );
				libraryTargets.forEach( ( target, index ) =>
					attachments.set( target.resolvedPath, {
						...reserved[ index ],
						file: site.resolve( reserved[ index ].file ),
					} )
				);
			}

			const requests = targets.map( ( image ) => ( {
				prompt: composeImagePrompt( image, {
					siteContext: args.siteContext,
					imageGrade: args.imageGrade,
				} ),
				aspectRatio: image.aspectRatio,
			} ) );

			const generation = generateImages( requests )
				.catch( ( error ): GenerateImageResult[] =>
					requests.map( () => ( { ok: false, error: String( error ) } ) )
				)
				.then( async ( results ) => {
					const failures: string[] = [];
					await Promise.all(
						results.map( async ( result, index ) => {
							const target = targets[ index ];
							if ( ! result.ok || ! result.bytes ) {
								const hint = result.filtered
									? ' (safety filter — rewrite the subject to avoid the sensitive element and call generate_images again for this image)'
									: '';
								failures.push( `FAILED ${ target.path }: ${ result.error }${ hint }` );
								return;
							}
							const file = attachments.get( target.resolvedPath )?.file ?? target.resolvedPath;
							await site.files.write( file, result.bytes );
						} )
					);
					if ( libraryTargets.length ) {
						const ids = ( ok: boolean ) =>
							libraryTargets
								.filter( ( target ) => results[ targets.indexOf( target ) ].ok === ok )
								.map( ( target ) => attachments.get( target.resolvedPath )!.id );
						await evalWithData( site, LIVE_FINALIZE_ATTACHMENTS, {
							ready: ids( true ),
							failed: ids( false ),
						} );
					}
					return failures.length
						? `These images failed, and any attachment reserved for them was removed. Drop them from the markup or generate them again:\n${ failures.join(
								'\n'
						  ) }`
						: undefined;
				} );

			return {
				...textResult(
					[
						`Generating ${ targets.length } image${
							targets.length === 1 ? '' : 's'
						} in the background. Use them in the markup now:`,
						...targets.map( ( target ) => {
							const attachment = attachments.get( target.resolvedPath );
							return attachment
								? `- ${ attachment.file }, attachment ID ${ attachment.id }, URL ${ attachment.url }`
								: `- ${ target.path }`;
						} ),
					].join( '\n' )
				),
				pending: generation,
			};
		},
		{
			promptSnippet:
				'Generate AI images (WebP) from text specs into a site: images under its wp-content/uploads/ are added to the media library, others (theme imagery) stay files. Batch all the images a page needs into one call. Load the `imagery` skill first for spec-writing rules and file placement.',
			title: () => __( 'Generate images' ),
			annotations: REMOTE_CHANGE,
		}
	);
