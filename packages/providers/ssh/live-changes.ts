import { z } from 'zod';
import { inSite, shellQuote, uploadWpCli, withSsh, wpJson, type SshConnection } from './shell';
import type { LiveChanges } from '../types';

/*
 * Counts what changed in the live database since STUDIO_SINCE, a Unix time on the server's clock.
 * It reads the tables themselves: WP-CLI runs without the site's plugins here, so WooCommerce's
 * order types and tables aren't registered.
 *
 * Left out is what WordPress and WooCommerce write without anyone changing the site: revisions,
 * auto-drafts, caches, unfinished checkouts, and the notes and logs they keep as comments. So are the
 * sitemaps Jetpack rebuilds on a schedule.
 */
const COUNT_CHANGES = `global $wpdb;
$since = gmdate( 'Y-m-d H:i:s', (int) getenv( 'STUDIO_SINCE' ) );
$count = function ( $from_where ) use ( $wpdb, $since ) {
	$found = $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM $from_where", $since ) );
	if ( null === $found ) {
		WP_CLI::error( $wpdb->last_error ? $wpdb->last_error : 'The database could not be read.' );
	}
	return (int) $found;
};
$design = "'wp_template','wp_template_part','wp_navigation','wp_block','wp_global_styles','nav_menu_item','custom_css'";
$orders = "'shop_order','shop_order_refund','shop_subscription'";
$ignored = "'revision','customize_changeset','oembed_cache','user_request','scheduled-action','shop_order_placehold','patterns_ai_data','jp_sitemap_master','jp_sitemap_index','jp_sitemap','jp_img_sitemap_index','jp_img_sitemap','jp_vid_sitemap_index','jp_vid_sitemap'";
$posts = "{$wpdb->posts} WHERE post_modified_gmt >= %s AND post_status NOT IN ('auto-draft','wc-checkout-draft')";
$changes = array(
	'posts' => $count( "$posts AND post_type NOT IN ($design,$orders,$ignored)" ),
	'siteDesign' => $count( "$posts AND post_type IN ($design)" ),
	'comments' => $count( "{$wpdb->comments} WHERE comment_date_gmt >= %s AND comment_approved IN ('0','1') AND comment_type NOT IN ('order_note','action_log','webhook_delivery')" ),
	'orders' => $count( "$posts AND post_type IN ($orders)" ),
);
// WooCommerce keeps orders in a table of its own, and can copy them to posts as well.
$table = $wpdb->prefix . 'wc_orders';
if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) ) ) {
	$changes['orders'] = max( $changes['orders'], $count( "$table WHERE date_updated_gmt >= %s AND status NOT IN ('auto-draft','wc-checkout-draft')" ) );
}
echo json_encode( $changes );`;

const changesSchema = z.object( {
	posts: z.number(),
	siteDesign: z.number(),
	comments: z.number(),
	orders: z.number(),
} );

// What changed on the server's site after `since`, a time on this computer's clock.
export async function fetchLiveChangesOverSsh(
	site: SshConnection,
	since: string
): Promise< LiveChanges > {
	return withSsh( site, async ( ssh ) => {
		const wpCli = await uploadWpCli( ssh, site );
		// The clocks can differ. Comparing after the reply arrives errs towards an earlier time, which
		// can only report more changes.
		const serverNow = Number( ( await ssh.run( 'date +%s' ) ).trim().split( '\n' ).pop() );
		if ( ! Number.isInteger( serverNow ) || serverNow <= 0 ) {
			throw new Error( 'The server did not report its time.' );
		}
		const sinceOnServer = serverNow - Math.ceil( ( Date.now() - Date.parse( since ) ) / 1000 );
		const output = await ssh.run( `${ inSite( site, wpCli ) }
export STUDIO_SINCE=${ sinceOnServer }
studio_wp eval ${ shellQuote( COUNT_CHANGES ) }` );
		return changesSchema.parse( wpJson( output ) );
	} );
}
