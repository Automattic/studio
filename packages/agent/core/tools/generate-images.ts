import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import {
	composeImagePrompt,
	IMAGE_ASPECT_RATIOS,
	IMAGE_STYLES,
} from '@studio/agent/core/image-generation';
import { platform } from '@studio/agent/core/platform';
import { evalWithData, openSiteOf } from '@studio/agent/core/site-access';
import { defineTool, REMOTE_CHANGE } from './define-tool';
import { textResult } from './utils';
import type { GenerateImageResult } from '@studio/providers';

const MAX_IMAGES_PER_CALL = 20;

// Exported for tests. Generated files are jailed to the sites root like the
// pi Write tool, and must be WebPs — the only format the pipeline delivers.
export function resolveImageFilePath( sitesRoot: string, filePath: string ): string {
	const { path } = platform();
	const resolved = path.resolve( filePath );
	if ( resolved !== sitesRoot && ! resolved.startsWith( sitesRoot + path.sep ) ) {
		throw new Error(
			`Image path must be inside the Studio sites directory (${ sitesRoot }): ${ filePath }`
		);
	}
	if ( ! /\.webp$/i.test( resolved ) ) {
		throw new Error( `Image path must end in .webp: ${ filePath }` );
	}
	return resolved;
}

interface Attachment {
	id: number;
	file: string;
	url: string;
}

// Media-library images get their attachment before they are generated, so the
// result can give their IDs and URLs right away. A host can keep uploads outside WordPress's own
// folder: the file is then named by its full path.
const RESERVE_ATTACHMENTS = `$upload = wp_upload_dir();
if ( $upload['error'] ) {
	WP_CLI::error( $upload['error'] );
}
$folder = 0 === strpos( $upload['path'], ABSPATH ) ? substr( $upload['path'], strlen( ABSPATH ) ) : $upload['path'];
$reserved = array();
foreach ( $data as $name ) {
	$filename = wp_unique_filename( $upload['path'], $name );
	// Reserve the filename too, including when a theme asset and content image share a name.
	$file = $upload['path'] . '/' . $filename;
	$handle = fopen( $file, 'x' );
	if ( $handle ) {
		fclose( $handle );
		$id = wp_insert_attachment( array(
			'guid' => $upload['url'] . '/' . $filename,
			'post_mime_type' => 'image/webp',
			'post_title' => pathinfo( $filename, PATHINFO_FILENAME ),
			'post_status' => 'inherit',
		), $file );
		if ( ! $id ) {
			unlink( $file );
		}
	}
	if ( ! $handle || ! $id ) {
		foreach ( $reserved as $attachment ) {
			wp_delete_attachment( $attachment['id'], true );
		}
		WP_CLI::error( 'Could not reserve the image attachment.' );
	}
	$reserved[] = array( 'id' => $id, 'file' => $folder . '/' . $filename, 'url' => wp_get_attachment_url( $id ) );
}
echo wp_json_encode( $reserved );`;

const FINALIZE_ATTACHMENTS = `require_once ABSPATH . 'wp-admin/includes/image.php';
foreach ( $data['ready'] as $id ) {
	$file = get_attached_file( $id );
	update_post_meta( $id, '_studio_image_hash', hash_file( 'sha256', $file ) );
	wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $file ) );
	update_post_meta( $id, '_studio_attached_hash', hash_file( 'sha256', get_attached_file( $id ) ) );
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
		"Generate AI images (WebP) from text specs and write them to files inside a site. Every image is added to the site's media library. Paths outside wp-content/uploads/ also receive a copy, for example in a theme's assets/images. " +
			'Load the `imagery` skill FIRST — it defines how to write subjects and page context, which aspect ratio fits which layout slot, and where generated images go (theme assets or the media library). ' +
			'Batch every image a page or site needs into as few calls as possible; each call accepts up to ' +
			`${ MAX_IMAGES_PER_CALL } images and generates them concurrently. ` +
			"The call returns at once with each image's path, and its media library attachment ID and URL, while the images are generated in the background: the tools that render the site wait for them, and any that failed is reported with a later tool result. " +
			'Failures are reported per image: a safety-filtered image should be retried once with a rewritten subject; other failures should lead you to adapt the layout rather than leave a broken image reference.',
		{
			images: Type.Array(
				Type.Object( {
					path: Type.String( {
						description: `${
							live ? LIVE_PATH : LOCAL_PATH
						} Under a site's wp-content/uploads/, the image is imported into the media library: the file moves to the uploads folder WordPress picks, and the result gives that path, its attachment ID and its URL. Anywhere else, such as a theme's assets/images, a copy also stays at this path.`,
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
				context.liveSite ? image.path : resolveImageFilePath( context.host.sitesRoot, image.path )
			);
			const site = await openSiteOf( context, files );
			const targets = args.images.map( ( image, index ) => {
				if ( ! /\.webp$/i.test( image.path ) ) {
					throw new Error( `Image path must end in .webp: ${ image.path }` );
				}
				return { ...image, resolvedPath: site.resolve( files[ index ] ) };
			} );
			const output = await evalWithData(
				site,
				RESERVE_ATTACHMENTS,
				targets.map( ( target ) => platform().path.basename( target.resolvedPath ) )
			);
			const reserved: Attachment[] = JSON.parse( output.trim().split( '\n' ).pop() ?? '[]' );
			const attachments = targets.map( ( target, index ) => {
				const attachment = reserved[ index ];
				const file = site.resolve( attachment.file );
				const inUploads = target.resolvedPath
					.replace( /\\/g, '/' )
					.includes( '/wp-content/uploads/' );
				return { ...attachment, file, copy: inUploads ? undefined : target.resolvedPath };
			} );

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
					const copyFailures: string[] = [];
					const saved = await Promise.all(
						targets.map( async ( target, index ) => {
							const result = results[ index ];
							if ( ! result?.ok || ! result.bytes ) {
								const hint = result?.filtered
									? ' (safety filter — rewrite the subject to avoid the sensitive element and call generate_images again for this image)'
									: '';
								failures.push(
									`FAILED ${ target.path }: ${ result?.error ?? 'No image returned' }${ hint }`
								);
								return false;
							}
							const { file, copy } = attachments[ index ];
							try {
								await site.files.write( file, result.bytes );
							} catch ( error ) {
								failures.push( `FAILED ${ target.path }: ${ String( error ) }` );
								return false;
							}
							if ( copy ) {
								try {
									await site.files.write( copy, result.bytes );
								} catch ( error ) {
									const { id, url } = attachments[ index ];
									copyFailures.push(
										`Could not write ${ copy }: ${ String(
											error
										) }. Use the saved Media Library attachment ID ${ id }, URL ${ url } instead.`
									);
								}
							}
							return true;
						} )
					);
					const ids = ( ok: boolean ) =>
						attachments.filter( ( _, index ) => saved[ index ] === ok ).map( ( { id } ) => id );
					await evalWithData( site, FINALIZE_ATTACHMENTS, {
						ready: ids( true ),
						failed: ids( false ),
					} );
					if ( failures.length )
						failures.unshift(
							'These images failed, and any attachment reserved for them was removed. Drop them from the markup and adapt the layout. Do not generate them again unless the safety filter rejected them or the user asks:'
						);
					return [ ...failures, ...copyFailures ].join( '\n' ) || undefined;
				} );

			return {
				...textResult(
					[
						`Generating ${ targets.length } image${
							targets.length === 1 ? '' : 's'
						} in the background. Use them in the markup now:`,
						...attachments.map(
							( { file, copy, id, url } ) =>
								`- ${ copy ?? file }, attachment ID ${ id }, URL ${ url }`
						),
					].join( '\n' )
				),
				pending: generation,
			};
		},
		{
			promptSnippet:
				'Generate AI images (WebP) from text specs into a site: all images go into the media library and theme images also stay in the theme. Batch all the images a page needs into one call. Load the `imagery` skill first for spec-writing rules and file placement.',
			title: () => __( 'Generate images' ),
			annotations: REMOTE_CHANGE,
		}
	);

export const generateImagesTool = createGenerateImagesTool();
