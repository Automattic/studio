import { evalWithData, type SiteAccess } from './site-access';

// The template for each page whose own template would print its title above the heading its content
// carries: one of the theme's page templates that shows the content without the title.
const FIND_TEMPLATES = `$render = function ( $template ) {
	return $template ? serialize_blocks( resolve_pattern_blocks( parse_blocks( $template->content ) ) ) : '';
};
$find = function ( $id ) use ( $render, $data ) {
	$page = $id ? get_post( $id ) : null;
	if ( ! wp_is_block_theme() || 'page' !== ( $page ? $page->post_type : $data['type'] ) ) {
		return null;
	}
	if ( $page && ( get_page_template_slug( $page ) || (int) get_option( 'page_for_posts' ) === $page->ID ) ) {
		return null;
	}
	$templates = array_column( get_block_templates( array(), 'wp_template' ), null, 'slug' );
	$front     = $page && 'page' === get_option( 'show_on_front' ) && (int) get_option( 'page_on_front' ) === $page->ID;
	$slugs     = array( $front ? 'front-page' : '', $page ? 'page-' . $page->post_name : '', $page ? 'page-' . $page->ID : '', 'page', 'singular', 'index' );
	$used      = current( array_filter( array_map( fn( $slug ) => $templates[ $slug ] ?? null, $slugs ) ) );
	if ( ! str_contains( $render( $used ), '<!-- wp:post-title' ) ) {
		return null;
	}
	foreach ( array_keys( wp_get_theme()->get_page_templates( $page ) ) as $slug ) {
		$content = $render( $templates[ $slug ] ?? null );
		if ( str_contains( $content, '<!-- wp:post-content' ) && ! str_contains( $content, '<!-- wp:post-title' ) ) {
			return $slug;
		}
	}
	return null;
};
echo 'TEMPLATES=' . wp_json_encode( array_map( $find, $data['ids'] ) );`;

/**
 * The template to save each page in `ids` with, so a page whose content has its own main heading
 * doesn't show its title as a second one. An ID of 0 is a page about to be created. `undefined`
 * leaves a page's template as it is, as when someone already chose one.
 */
export async function findTitlelessTemplates(
	site: SiteAccess,
	args: string[],
	content: string,
	ids: number[]
): Promise< ( string | undefined )[] > {
	const chosen = args.some( ( arg ) => /^--(?:page_template|meta_input)=/.test( arg ) );
	const type = args.find( ( arg ) => arg.startsWith( '--post_type=' ) )?.split( '=' )[ 1 ];
	if ( chosen || ! /<h1[\s>]/i.test( content ) || ( ids.includes( 0 ) && type !== 'page' ) ) {
		return ids.map( () => undefined );
	}
	try {
		const output = await evalWithData( site, FIND_TEMPLATES, { ids, type } );
		const found: ( string | null )[] = JSON.parse(
			output.slice( output.lastIndexOf( 'TEMPLATES=' ) + 'TEMPLATES='.length )
		);
		return ids.map( ( _, index ) => found[ index ] ?? undefined );
	} catch {
		// The page still saves, with its title showing.
		return ids.map( () => undefined );
	}
}
