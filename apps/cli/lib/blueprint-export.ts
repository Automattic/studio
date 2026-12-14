import { once } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { __, sprintf } from '@wordpress/i18n';
import { ZipArchive } from 'archiver';
import { glob } from 'glob';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import { LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

// What a copy of the site carries: published content, the theme, the media that content uses and a
// few options. Never users, comments, plugin settings, `wp-config.php` or anything else in the
// database. Attachment posts stay out of the WXR: the importer can only create them by downloading
// each file from the original site, which the person copying it can't reach. The files go in
// `uploads.zip`, and a step after the import makes their attachments.
const CONTENT_POST_TYPES = [
	'post',
	'page',
	'wp_block',
	'wp_global_styles',
	'wp_navigation',
	'wp_template',
	'wp_template_part',
	'wp_font_family',
	'wp_font_face',
];
// The importer rewrites the original site's URLs to the new site's. An address that can't resolve
// keeps it from fetching anything from whatever runs on the builder's port on the copier's computer.
const SOURCE_URL = 'https://site.invalid';
const COPIED_OPTIONS = [ 'blogname', 'blogdescription', 'permalink_structure' ];
const MEDIA_EXTENSION =
	/\.(avif|gif|ico|jpeg|jpg|m4a|mov|mp3|mp4|ogg|pdf|png|svg|ttf|wav|webm|webp|woff|woff2)$/i;

type PostRef = { type: string; name: string };
type Media = {
	id: number;
	file: string;
	mime: string;
	title: string;
	alt: string;
	parent: PostRef | null;
	meta: unknown;
};

type SiteInfo = {
	ids: number[];
	urls: string[];
	stylesheet: string;
	template: string;
	options: Record< string, string >;
	frontPage: string | null;
	media: Media[];
	thumbnails: ( PostRef & { media: number } )[];
	siteLogo: number;
	siteIcon: number;
	// Paths in the uploads folder: every size of the media, and the other files the content links to.
	files: string[];
};

// The media the published content uses: featured images, files attached to it or linked from it,
// and the site's logo and icon. Media only drafts or private posts use stays out.
const SITE_INFO_PHP = `
$front = 'page' === get_option( 'show_on_front' ) ? get_post( get_option( 'page_on_front' ) ) : null;
$ids = get_posts( array(
	'post_type'   => ${ JSON.stringify( CONTENT_POST_TYPES ) },
	'post_status' => array( 'publish', 'inherit' ),
	'numberposts' => -1,
	'fields'      => 'ids',
) );
$ref = function ( $post ) {
	return $post ? array( 'type' => $post->post_type, 'name' => $post->post_name ) : null;
};
$baseurl = wp_get_upload_dir()['baseurl'];
$basedir = wp_get_upload_dir()['basedir'];
$wanted = array();
$linked = array();
$thumbnails = array();
foreach ( $ids as $id ) {
	$thumbnail = (int) get_post_meta( $id, '_thumbnail_id', true );
	if ( $thumbnail ) {
		$wanted[ $thumbnail ] = true;
		$thumbnails[] = $ref( get_post( $id ) ) + array( 'media' => $thumbnail );
	}
	$content = str_replace( '\\/', '/', get_post_field( 'post_content', $id ) );
	preg_match_all( '~/wp-content/uploads/([^"\\'\\\\s?#)<>]+)~', $content, $matches );
	foreach ( $matches[1] as $path ) {
		$path = rawurldecode( $path );
		$linked[ $path ] = true;
		$original = preg_replace( '/-(\\d+x\\d+|scaled)(\\.\\w+)$/', '$2', $path );
		foreach ( array_unique( array( $path, $original ) ) as $candidate ) {
			$attachment = attachment_url_to_postid( $baseurl . '/' . $candidate );
			if ( $attachment ) {
				$wanted[ $attachment ] = true;
				break;
			}
		}
	}
}
foreach ( get_posts( array(
	'post_type'       => 'attachment',
	'post_status'     => 'inherit',
	'post_parent__in' => $ids ? $ids : array( 0 ),
	'numberposts'     => -1,
	'fields'          => 'ids',
) ) as $attachment ) {
	$wanted[ $attachment ] = true;
}
$logo = (int) get_option( 'site_logo' );
$icon = (int) get_option( 'site_icon' );
foreach ( array( $logo, $icon ) as $attachment ) {
	if ( $attachment ) {
		$wanted[ $attachment ] = true;
	}
}
$media = array();
$files = array_keys( $linked );
foreach ( array_keys( $wanted ) as $attachment ) {
	$post = get_post( $attachment );
	$file = get_post_meta( $attachment, '_wp_attached_file', true );
	if ( ! $post || 'attachment' !== $post->post_type || ! $file ) {
		continue;
	}
	$meta = wp_get_attachment_metadata( $attachment );
	$meta = is_array( $meta ) ? $meta : array();
	unset( $meta['image_meta'] );
	$dir = dirname( $file ) === '.' ? '' : dirname( $file ) . '/';
	$files[] = $file;
	foreach ( isset( $meta['sizes'] ) ? $meta['sizes'] : array() as $size ) {
		$files[] = $dir . $size['file'];
	}
	if ( isset( $meta['original_image'] ) ) {
		$files[] = $dir . $meta['original_image'];
	}
	$parent = get_post( $post->post_parent );
	$media[] = array(
		'id'     => $attachment,
		'file'   => $file,
		'mime'   => $post->post_mime_type,
		'title'  => $post->post_title,
		'alt'    => (string) get_post_meta( $attachment, '_wp_attachment_image_alt', true ),
		'parent' => $parent && in_array( $parent->ID, $ids ) ? $ref( $parent ) : null,
		'meta'   => (object) $meta,
	);
}
echo wp_json_encode( array(
	'ids'        => $ids,
	'media'      => $media,
	'thumbnails' => $thumbnails,
	'siteLogo'   => $logo,
	'siteIcon'   => $icon,
	'files'      => array_values( array_filter( array_unique( $files ), function ( $file ) use ( $basedir ) {
		return false === strpos( $file, '..' ) && is_file( $basedir . '/' . $file );
	} ) ),
	'urls'       => array_values( array_unique( array( home_url(), site_url() ) ) ),
	'stylesheet' => get_stylesheet(),
	'template'   => get_template(),
	'options'    => array_combine(
		${ JSON.stringify( COPIED_OPTIONS ) },
		array_map( 'get_option', ${ JSON.stringify( COPIED_OPTIONS ) } )
	),
	'frontPage'  => $front ? $front->post_name : null,
) );
`;

async function wpCli( site: ConfigSite, args: string[] ): Promise< string > {
	await using command = await runWpCliCommand( site, [ '--no-color', ...args ] );
	const [ stdout, stderr, exitCode ] = await Promise.all( [
		command.response.stdoutText,
		command.response.stderrText,
		command.response.exitCode,
	] );
	if ( exitCode !== 0 ) {
		throw new LoggerError(
			sprintf( __( 'Could not read the site: %s' ), stderr.trim() ),
			undefined,
			'blueprint_export'
		);
	}
	return stdout;
}

// The authors' names and emails stay out: the importer assigns everything to the new site's user.
export function sanitizeWxr( wxr: string, urls: string[] ): string {
	return urls
		.reduce( ( content, url ) => content.split( url ).join( SOURCE_URL ), wxr )
		.replace( /\s*<wp:author>[\s\S]*?<\/wp:author>/g, '' )
		.replace( /<dc:creator>[\s\S]*?<\/dc:creator>/g, '<dc:creator></dc:creator>' );
}

function toPhpSingleQuotedString( value: string ): string {
	return `'${ value.replace( /[\\']/g, ( char ) => `\\${ char }` ) }'`;
}

// Makes the attachments for the media files the copy carries, and points the featured images, logo
// and icon at them.
const ATTACH_MEDIA_PHP = `
$uploads = wp_get_upload_dir()['baseurl'];
$find = function ( $ref ) {
	$posts = $ref ? get_posts( array(
		'name'        => $ref['name'],
		'post_type'   => $ref['type'],
		'post_status' => 'any',
		'numberposts' => 1,
	) ) : array();
	return $posts ? $posts[0]->ID : 0;
};
$ids = array();
foreach ( $data['media'] as $media ) {
	$id = wp_insert_attachment( array(
		'post_title'     => $media['title'],
		'post_mime_type' => $media['mime'],
		'post_status'    => 'inherit',
		'guid'           => $uploads . '/' . $media['file'],
	), $media['file'], $find( $media['parent'] ) );
	if ( ! $id ) {
		continue;
	}
	wp_update_attachment_metadata( $id, $media['meta'] );
	if ( '' !== $media['alt'] ) {
		update_post_meta( $id, '_wp_attachment_image_alt', $media['alt'] );
	}
	$ids[ $media['id'] ] = $id;
}
foreach ( $data['thumbnails'] as $thumbnail ) {
	$post = $find( $thumbnail );
	if ( $post && isset( $ids[ $thumbnail['media'] ] ) ) {
		set_post_thumbnail( $post, $ids[ $thumbnail['media'] ] );
	}
}
foreach ( array( 'site_logo' => $data['siteLogo'], 'site_icon' => $data['siteIcon'] ) as $option => $media ) {
	if ( isset( $ids[ $media ] ) ) {
		update_option( $option, $ids[ $media ] );
	}
}
`;

function getBlueprint( themes: string[], info: Omit< SiteInfo, 'ids' | 'urls' | 'files' > ) {
	const media = {
		media: info.media,
		thumbnails: info.thumbnails,
		siteLogo: info.siteLogo,
		siteIcon: info.siteIcon,
	};
	return {
		$schema: 'https://playground.wordpress.net/blueprint-schema.json',
		landingPage: '/',
		steps: [
			{
				step: 'runPHP',
				code: "<?php require '/wordpress/wp-load.php'; foreach ( get_posts( array( 'post_type' => array( 'post', 'page' ), 'post_status' => 'any', 'numberposts' => -1 ) ) as $post ) { wp_delete_post( $post->ID, true ); }",
			},
			...themes.map( ( theme ) => ( {
				step: 'installTheme',
				themeData: { resource: 'bundled', path: `/themes/${ theme }.zip` },
				options: { activate: theme === info.stylesheet, targetFolderName: theme },
			} ) ),
			{
				step: 'unzip',
				zipFile: { resource: 'bundled', path: '/uploads.zip' },
				extractToPath: '/wordpress/wp-content/uploads',
			},
			{ step: 'importWxr', file: { resource: 'bundled', path: '/content.xml' } },
			{ step: 'setSiteOptions', options: info.options },
			...( info.frontPage
				? [
						{
							step: 'runPHP',
							code: `<?php require '/wordpress/wp-load.php'; $page = get_page_by_path( ${ toPhpSingleQuotedString(
								info.frontPage
							) } ); if ( $page ) { update_option( 'show_on_front', 'page' ); update_option( 'page_on_front', $page->ID ); }`,
						},
				  ]
				: [] ),
			...( info.media.length
				? [
						{
							step: 'runPHP',
							code: `<?php require '/wordpress/wp-load.php'; $data = json_decode( ${ toPhpSingleQuotedString(
								JSON.stringify( media )
							) }, true );${ ATTACH_MEDIA_PHP }`,
						},
				  ]
				: [] ),
		],
	};
}

// Stored from buffers, so each entry's size is in its header: the runner's `unzip` step reads entries
// whose sizes come after the data (as streamed entries have) as empty files. Media is compressed already.
async function zip(
	zipPath: string,
	files: { name: string; sourcePath?: string; content?: string }[]
): Promise< void > {
	const output = fs.createWriteStream( zipPath );
	const archive = new ZipArchive( { store: true } );
	const closed = once( output, 'close' );
	archive.pipe( output );
	for ( const { name, sourcePath, content } of files ) {
		const appended = once( archive, 'entry' );
		archive.append(
			sourcePath ? await fs.promises.readFile( sourcePath ) : Buffer.from( content ?? '' ),
			{ name }
		);
		await appended;
	}
	await archive.finalize();
	await closed;
}

async function listFiles( directory: string, pattern: string, prefix = '' ) {
	const names = await glob( pattern, {
		cwd: directory,
		nodir: true,
		ignore: [ '**/node_modules/**', '**/.git/**' ],
	} );
	return names.map( ( name ) => ( {
		name: path.posix.join( prefix, name.split( path.sep ).join( '/' ) ),
		sourcePath: path.join( directory, name ),
	} ) );
}

/**
 * Writes a Blueprint bundle anyone can open in WordPress Studio to start a site like this one.
 */
export async function exportBlueprint( site: ConfigSite, zipPath: string ): Promise< void > {
	const info = JSON.parse( await wpCli( site, [ 'eval', SITE_INFO_PHP ] ) ) as SiteInfo;
	const staging = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-blueprint-' ) );
	try {
		const exportArgs = [
			'export',
			`--dir=${ staging }`,
			'--filename_format=content.xml',
			'--skip_comments',
		];
		// Without IDs, `wp export` would export everything.
		const ids = info.ids.length ? info.ids : [ 0 ];
		await wpCli( site, [ ...exportArgs, `--post__in=${ ids.join( ',' ) }` ] );
		const wxrPath = path.join( staging, 'content.xml' );
		await fs.promises.writeFile(
			wxrPath,
			sanitizeWxr( await fs.promises.readFile( wxrPath, 'utf8' ), info.urls )
		);

		const themes = [ ...new Set( [ info.template, info.stylesheet ] ) ];
		await fs.promises.mkdir( path.join( staging, 'themes' ) );
		for ( const theme of themes ) {
			await zip(
				path.join( staging, 'themes', `${ theme }.zip` ),
				await listFiles( path.join( site.path, 'wp-content', 'themes', theme ), '**/*', theme )
			);
		}
		const uploads = path.join( site.path, 'wp-content', 'uploads' );
		await zip(
			path.join( staging, 'uploads.zip' ),
			info.files
				.filter( ( file ) => MEDIA_EXTENSION.test( file ) )
				.map( ( file ) => ( { name: file, sourcePath: path.join( uploads, file ) } ) )
		);

		await zip( zipPath, [
			{
				name: 'blueprint.json',
				content: JSON.stringify( getBlueprint( themes, info ), null, '\t' ),
			},
			...( await listFiles( staging, '**/*' ) ),
		] );
	} finally {
		await fs.promises.rm( staging, { recursive: true, force: true } );
	}
}
