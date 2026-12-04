/**
 * The block markup a site renders, where it is held: its theme's templates,
 * template parts and patterns, and the content in the database WordPress
 * renders (posts, pages, templates, template parts, patterns and navigation
 * menus), and the saves that change it as an administrator's save in the
 * editor does.
 */
import { readFileSync } from 'fs';
import { mkdir, readdir, rm, writeFile } from 'fs/promises';
import path from 'path';
import { readWordPressSite } from '@studio/agent/node/site-database';
import { AS_ADMINISTRATOR, wpEval, wpEvalJson } from '@studio/agent/node/tools/utils';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';

/** Same-second edits can have equal lengths; the content hash distinguishes them. */
export const POST_VERSION = "post_modified_gmt || ' ' || studio_content_hash(post_content)";

export const RENDERED_TYPES = [
	'post',
	'page',
	'wp_template',
	'wp_template_part',
	'wp_block',
	'wp_navigation',
];

export const RENDERED = `post_type IN (${ RENDERED_TYPES.map( () => '?' ).join(
	', '
) }) AND post_status NOT IN ('auto-draft', 'inherit', 'trash')`;

/** A file or post of block markup, as it reads now. */
export interface Markup {
	file?: string;
	post?: number;
	// A post's type, as wp_template_part.
	type?: string;
	content: string;
}

/** A theme's template, template part and pattern files. */
export async function themeMarkupFiles( themeDir: string ): Promise< string[] > {
	const entries = await readdir( themeDir, { recursive: true, withFileTypes: true } ).catch(
		() => []
	);
	return entries
		.filter(
			( entry ) =>
				entry.isFile() &&
				/\.(html|php)$/.test( entry.name ) &&
				/^(templates|parts|patterns)$/.test( path.basename( entry.parentPath ) )
		)
		.map( ( entry ) => path.join( entry.parentPath, entry.name ) );
}

/**
 * The block markup of a theme's files, and of the rendered posts whose
 * content holds `holding` (as SQL LIKE matches it) when `posts` is set.
 */
export async function siteMarkup(
	siteRoot: string,
	themeDir: string | undefined,
	{ posts = true, holding = '%' }: { posts?: boolean; holding?: string } = {}
): Promise< Markup[] > {
	const files = themeDir ? await themeMarkupFiles( themeDir ) : [];
	return [
		...files.map( ( file ) => ( { file, content: readFileSync( file, 'utf8' ) } ) ),
		...( posts
			? await readWordPressSite( siteRoot, ( site ) =>
					site.query< { post: number; type: string; content: string } >(
						`SELECT ID AS post, post_type AS type, post_content AS content FROM ${ site.prefix }posts WHERE ${ RENDERED } AND post_content LIKE ?`,
						...RENDERED_TYPES,
						holding
					)
			  )
			: [] ),
	];
}

/**
 * Saves posts' content, each from its file, in one run of WordPress, as an
 * administrator's save in the editor does: through wp_update_post(), as the
 * site's administrator, and without the kses filters a user without
 * unfiltered_html saves through (kses_remove_filters()), which on a multisite
 * only a super admin has. A post WordPress refuses stops the saves after it.
 */
export async function savePosts(
	host: StudioAgentHost,
	site: HostSite,
	posts: Array< { id: number; file: string } >
): Promise< void > {
	if ( ! posts.length ) {
		return;
	}
	const php = `${ AS_ADMINISTRATOR }
kses_remove_filters();
foreach ( $data as $post ) {
	$saved = wp_update_post( wp_slash( array( 'ID' => (int) $post['id'], 'post_content' => file_get_contents( $post['file'] ) ) ), true );
	if ( is_wp_error( $saved ) ) { fwrite( STDERR, $saved->get_error_message() ); exit( 1 ); }
}`;
	await wpEval( host, site, php, posts );
}

/**
 * Publishes a new post of `type` with `slug` and `title`, its content from
 * `file`, as an administrator publishes one in the editor (wp_insert_post()),
 * and returns its ID and its address, which get_permalink() gives it.
 */
export async function createPost(
	host: StudioAgentHost,
	site: HostSite,
	post: { type: string; slug: string; title: string; file: string }
): Promise< { id: number; link: string } > {
	return wpEvalJson(
		host,
		site,
		`${ AS_ADMINISTRATOR }
kses_remove_filters();
$id = wp_insert_post( wp_slash( array( 'post_type' => $data['type'], 'post_status' => 'publish', 'post_name' => $data['slug'], 'post_title' => $data['title'], 'post_content' => file_get_contents( $data['file'] ) ) ), true );
if ( is_wp_error( $id ) ) { fwrite( STDERR, $id->get_error_message() ); exit( 1 ); }
echo wp_json_encode( array( 'id' => $id, 'link' => get_permalink( $id ) ) );`,
		post
	);
}

/** New content for a piece of markup. */
export type MarkupEdit = { item: Markup; content: string };

/**
 * Saves new content to where each piece of markup is held: its file, or its
 * post, the posts in one run of WordPress (savePosts()).
 */
export async function saveMarkup(
	host: StudioAgentHost,
	siteRoot: string,
	edits: MarkupEdit[]
): Promise< void > {
	const posts = edits.filter( ( { item } ) => ! item.file );
	for ( const { item, content } of edits.filter( ( edit ) => edit.item.file ) ) {
		await writeFile( item.file!, content, 'utf8' );
	}
	if ( ! posts.length ) {
		return;
	}
	const drafts = posts.map( ( { item } ) => ( {
		id: item.post!,
		file: path.join( siteRoot, 'tmp', `post-${ item.post }-${ process.pid }.html` ),
	} ) );
	await mkdir( path.join( siteRoot, 'tmp' ), { recursive: true } );
	try {
		await Promise.all(
			drafts.map( ( { file }, i ) => writeFile( file, posts[ i ].content, 'utf8' ) )
		);
		await savePosts( host, await host.sites.resolve( siteRoot ), drafts );
	} finally {
		await Promise.all( drafts.map( ( { file } ) => rm( file, { force: true } ) ) );
	}
}

/** Where a piece of markup is held, for a note. */
// A theme's file by its path in the theme, with `/` as WordPress names it on every system.
export const placeOf = ( item: Markup, from?: string ) =>
	item.file
		? from
			? path.relative( from, item.file ).split( path.sep ).join( '/' )
			: item.file
		: `post ${ item.post }`;
