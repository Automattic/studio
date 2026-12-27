import { evalWithData, type SiteAccess } from './site-access';

const LINK = /<!--\s+wp:navigation-(?:link|submenu)\s+(\{[\s\S]*?\})\s+\/?-->/g;

interface LinkAttributes {
	label?: string;
	id?: number;
	type?: string;
	url?: string;
	kind?: string;
	metadata?: { bindings?: Record< string, unknown > };
	[ name: string ]: unknown;
}

interface LinkedPost {
	id: number;
	type: string;
	url: string;
	status: string;
}

// The post each link names by its address on this site, or by its ID when it has no
// address. An address decides over an ID, which can be left from the page the item had before.
// An unpublished page is linked too: WordPress hides its item until the page is published, where a
// plain address would lead visitors to a 404. WordPress finds no such page by address, and a draft
// can have no slug yet, so its title gives the one it will get.
const FIND_POSTS = `$home = wp_parse_url( home_url() );
$origin = $home['scheme'] . '://' . $home['host'] . ( isset( $home['port'] ) ? ':' . $home['port'] : '' );
$unpublished = array( 'draft', 'pending', 'future', 'private' );
$find_unpublished = function ( $url ) use ( $origin, $home, $unpublished ) {
	$path = trim( substr( (string) wp_parse_url( $url, PHP_URL_PATH ), strlen( untrailingslashit( $home['path'] ?? '' ) ) ), '/' );
	if ( '' === $path || ! str_starts_with( $url, $origin . '/' ) ) {
		return null;
	}
	foreach ( get_posts( array( 'post_type' => 'page', 'post_status' => $unpublished, 'numberposts' => -1 ) ) as $page ) {
		$slug = $page->post_name ? $page->post_name : sanitize_title( $page->post_title );
		if ( ( $page->post_parent ? get_page_uri( $page->post_parent ) . '/' : '' ) . $slug === $path ) {
			return $page;
		}
	}
	return null;
};
echo 'LINKED=' . wp_json_encode( array_map( function ( $link ) use ( $origin, $unpublished, $find_unpublished ) {
	$url  = (string) ( $link['url'] ?? '' );
	$id   = (int) ( $link['id'] ?? 0 );
	$type = $link['type'] ?? '';
	$url  = str_starts_with( $url, '/' ) ? $origin . $url : $url;
	$id   = $url ? url_to_postid( $url ) : $id;
	$post = $id ? get_post( $id ) : $find_unpublished( $url );
	if ( ! $url && $type && $post && $type !== $post->post_type ) {
		return null; // The ID of something else, such as a category.
	}
	return $post && in_array( $post->post_status, array( 'publish', ...$unpublished ), true ) && is_post_type_viewable( $post->post_type )
		? array( 'id' => $post->ID, 'type' => $post->post_type, 'url' => get_permalink( $post ), 'status' => $post->post_status )
		: null;
}, $data ) );`;

// JSON as WordPress writes it in a block's comment (serialize_block_attributes()).
function blockJson( attributes: LinkAttributes ): string {
	return JSON.stringify( attributes )
		.replace( /--/g, '\\u002d\\u002d' )
		.replace( /</g, '\\u003c' )
		.replace( />/g, '\\u003e' )
		.replace( /&/g, '\\u0026' )
		.replace( /\\"/g, '\\u0022' );
}

function parseLink( json: string ): LinkAttributes | undefined {
	try {
		return JSON.parse( json );
	} catch {
		return undefined;
	}
}

// A link the agent left as an address or a bare ID. An anchor or a query is part of the
// address, which following the page would drop.
function isUnlinked( { id, url, kind, metadata }: LinkAttributes ): boolean {
	return (
		( Boolean( id ) || Boolean( url ) ) &&
		! /#|\?(?!(?:p|page_id)=\d+$)/.test( url ?? '' ) &&
		( ! kind || kind === 'post-type' ) &&
		! metadata?.bindings?.url
	);
}

/**
 * Links the menu items in `content` to the pages they name, as the editor's link picker does.
 * WordPress then marks the current page's item, and the item follows its page when the page's
 * address changes.
 */
export async function linkMenuItems(
	site: SiteAccess,
	content: string
): Promise< { content: string; notes: string[] } > {
	const links = [ ...content.matchAll( LINK ) ].flatMap( ( [ comment, json ] ) => {
		const attributes = parseLink( json );
		return attributes && isUnlinked( attributes ) ? [ { comment, json, attributes } ] : [];
	} );
	if ( ! links.length ) {
		return { content, notes: [] };
	}
	let posts: ( LinkedPost | null )[];
	try {
		const output = await evalWithData(
			site,
			FIND_POSTS,
			links.map( ( { attributes: { id, type, url } } ) => ( { id, type, url } ) )
		);
		posts = JSON.parse( output.slice( output.lastIndexOf( 'LINKED=' ) + 'LINKED='.length ) );
	} catch {
		// The menu still works as written.
		return { content, notes: [] };
	}
	const linked: string[] = [];
	const replacements = new Map< string, string >();
	links.forEach( ( { comment, json, attributes }, index ) => {
		const post = posts[ index ];
		if ( ! post ) {
			return;
		}
		const bound = {
			...attributes,
			type: post.type,
			id: post.id,
			url: post.url,
			kind: 'post-type',
			metadata: {
				...attributes.metadata,
				bindings: {
					...attributes.metadata?.bindings,
					url: { source: 'core/post-data', args: { field: 'link' } },
				},
			},
		};
		replacements.set(
			comment,
			comment.replace( json, () => blockJson( bound ) )
		);
		linked.push(
			`"${ attributes.label ?? post.url }" (${ post.type } ${ post.id }${
				post.status === 'publish'
					? ''
					: `, ${ post.status }: visitors don't see the item until it is published`
			})`
		);
	} );
	return {
		content: content.replace( LINK, ( comment ) => replacements.get( comment ) ?? comment ),
		notes: linked.length
			? [ `Menu items linked to their pages, so each follows its page: ${ linked.join( ', ' ) }.` ]
			: [],
	};
}
