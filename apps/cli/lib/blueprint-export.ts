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

// What a copy of the site carries: published content, the theme, media files and a few options.
// Never users, comments, plugin settings, `wp-config.php` or anything else in the database.
// Attachment posts stay out: the importer can only create them by downloading each file from the
// original site, which the person copying it can't reach. The files go in `uploads.zip` instead.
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
const MEDIA_PATTERN =
	'**/*.{avif,gif,ico,jpeg,jpg,m4a,mov,mp3,mp4,ogg,pdf,png,svg,ttf,wav,webm,webp,woff,woff2}';

type SiteInfo = {
	ids: number[];
	urls: string[];
	stylesheet: string;
	template: string;
	options: Record< string, string >;
	frontPage: string | null;
};

const SITE_INFO_PHP = `
$front = 'page' === get_option( 'show_on_front' ) ? get_post( get_option( 'page_on_front' ) ) : null;
echo wp_json_encode( array(
	'ids'        => get_posts( array(
		'post_type'   => ${ JSON.stringify( CONTENT_POST_TYPES ) },
		'post_status' => array( 'publish', 'inherit' ),
		'numberposts' => -1,
		'fields'      => 'ids',
	) ),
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

function getBlueprint( themes: string[], info: Omit< SiteInfo, 'ids' | 'urls' > ) {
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
		await zip(
			path.join( staging, 'uploads.zip' ),
			await listFiles( path.join( site.path, 'wp-content', 'uploads' ), MEDIA_PATTERN )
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
