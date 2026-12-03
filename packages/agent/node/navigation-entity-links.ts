/**
 * Navigation links to the site's own posts and pages that hold only a url.
 * WordPress marks a navigation link current, and gives it aria-current, only
 * when its `id` is the page being viewed
 * (render_block_core_navigation_link() in wp-includes/blocks/navigation-link.php),
 * and renders its href from that `id` through the core/post-data binding
 * (wp-includes/block-bindings/post-data.php), so it follows the page when
 * its slug changes. A link typed as a url has neither: it is never current
 * and breaks when the page is renamed (eval63 page-linked-menu, both arms).
 *
 * Studio links each such link in the content it saves to the page its url
 * names, and binds one holding an id but no binding (its href is otherwise
 * the url it was saved with), as the block editor's link picker does when a page is chosen
 * (buildNavigationLinkEntityBinding() in wp-includes/js/dist/block-library.js):
 * `type`, `id`, `kind: post-type` and the url bound to core/post-data's link.
 * The reverse of bindNavigationLinks() in block-validator.ts, which binds a
 * link with an id and no url: resolving a url takes the site's WordPress, and
 * a page's id belongs in the site's saved content, not a theme's files.
 */
import { AS_ADMINISTRATOR, printedJson, wpEval } from '@studio/agent/node/tools/utils';
import type { ChangeReport } from '@studio/agent/node/site-changes';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';

const NAVIGATION_LINK = /<!--\s+wp:navigation-(?:link|submenu)\s/;

const LINK_PHP = `${ AS_ADMINISTRATOR }
kses_remove_filters();
$linked = array();
$link   = function ( $blocks ) use ( &$link, &$linked ) {
	foreach ( $blocks as &$block ) {
		$attrs = $block['attrs'];
		$unbound = empty( $attrs['metadata']['bindings']['url'] ) && ( empty( $attrs['kind'] ) || 'post-type' === $attrs['kind'] );
		if ( in_array( $block['blockName'], array( 'core/navigation-link', 'core/navigation-submenu' ), true ) && $unbound && ( ! empty( $attrs['id'] ) || ! empty( $attrs['url'] ) ) ) {
			$id   = empty( $attrs['id'] ) ? url_to_postid( $attrs['url'] ) : (int) $attrs['id'];
			$post = $id ? get_post( $id ) : null;
			if ( $post && 'publish' === $post->post_status ) {
				$attrs['type'] = $post->post_type;
				$attrs['id']   = $post->ID;
				$attrs['kind'] = 'post-type';
				$attrs['metadata']['bindings']['url'] = array( 'source' => 'core/post-data', 'args' => array( 'field' => 'link' ) );
				$block['attrs'] = $attrs;
				$linked[]       = sprintf( '"%s" to %s %d', $attrs['label'] ?? $attrs['url'], $post->post_type, $post->ID );
			}
		}
		$block['innerBlocks'] = $link( $block['innerBlocks'] );
	}
	return $blocks;
};
$result = array();
foreach ( $data as $id ) {
	$linked = array();
	$blocks = $link( parse_blocks( (string) get_post_field( 'post_content', $id ) ) );
	if ( $linked ) {
		wp_update_post( wp_slash( array( 'ID' => $id, 'post_content' => serialize_blocks( $blocks ) ) ) );
		$result[ $id ] = $linked;
	}
}
echo 'LINKED=' . wp_json_encode( (object) $result );`;

/** Links the navigation links in `posts` that name a page by url only to that page. */
export async function navigationEntityLinkReport(
	host: StudioAgentHost,
	site: HostSite,
	posts: { id: number; type: string; content: string }[]
): Promise< ChangeReport[] > {
	const unlinked = posts.filter( ( post ) => NAVIGATION_LINK.test( post.content ) );
	if ( ! unlinked.length ) {
		return [];
	}
	const linked = await wpEval(
		host,
		site,
		LINK_PHP,
		unlinked.map( ( post ) => Number( post.id ) )
	).then(
		( output ) => printedJson< Record< string, string[] > >( output, 'LINKED=' ),
		() => ( {} )
	);
	return Object.entries( linked ).map( ( [ id, links ] ) => ( {
		key: `navigation links of ${ id }`,
		summary: `${ site.name } post ${ id }: Studio linked the navigation links ${ links.join(
			', '
		) } by id, as the editor's link picker does, so each is marked current on its page and follows it when its slug changes: a link with only a url is neither (render_block_core_navigation_link() in wp-includes/blocks/navigation-link.php, the core/post-data binding in wp-includes/block-bindings/post-data.php).`,
	} ) );
}
