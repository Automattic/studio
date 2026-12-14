<?php
/**
 * On an unlaunched WordPress.com preview, a bar along the bottom of the site that says who can see
 * it, links to launching it and to building one like it with WordPress Studio, from the copy of the
 * site next to this file when the preview carries one. It stands in for WordPress.com's own preview
 * card and keeps the launch link that card would show.
 *
 * @package WP_Studio
 */

namespace WP_Studio\Preview;

defined( 'ABSPATH' ) || exit;

// Where the bar links, written by WordPress Studio when it builds the preview: `href`, and `remix`,
// WordPress Remix's page for the copy, or '' when the preview carries none.
const OPTION = 'wp_studio_preview';
const COPY   = __DIR__ . '/remix.zip';
// The bar's design name in WordPress.com's preview badge stats.
const BADGE  = 'studio_bar';

/**
 * Whether the site is a WordPress.com preview, which has wpcomsh's private site functions.
 *
 * @return bool
 */
function is_preview() {
	return function_exists( 'Private_Site\site_launch_status' );
}

/**
 * The links WordPress Studio wrote for the bar.
 *
 * @return array{href: string, remix: string}
 */
function links() {
	$links = json_decode( (string) get_option( OPTION, '' ), true );
	return wp_parse_args(
		is_array( $links ) ? $links : array(),
		array(
			'href'  => 'https://wordpress.studio/',
			'remix' => '',
		)
	);
}

/**
 * The launch link WordPress.com's badge would show, so who sees one and where it leads stay its
 * decision. A WordPress.com with the `wpcom_preview_site_badge` filter lets the bar take the badge's
 * place and counts its views and clicks under BADGE. An older one prints its card, read from a buffer.
 *
 * @return array{url: string, new_tab: bool, counted: bool}|null The link, or null when WordPress.com
 *                                                                 shows none.
 */
function launch() {
	if ( ! function_exists( 'wpcom_preview_site_badge' ) || ! remove_action( 'wp_footer', 'wpcom_preview_site_badge' ) ) {
		return null;
	}
	$badge = null;
	$take  = function ( $replacement, $offered ) use ( &$badge ) {
		if ( null !== $replacement ) {
			return $replacement;
		}
		$badge = $offered;
		return BADGE;
	};
	add_filter( 'wpcom_preview_site_badge', $take, 10, 2 );
	ob_start();
	wpcom_preview_site_badge();
	$card = (string) ob_get_clean();
	remove_filter( 'wpcom_preview_site_badge', $take, 10 );
	if ( $badge ) {
		return array(
			'url'     => $badge['url'],
			'new_tab' => ! empty( $badge['new_tab'] ),
			'counted' => true,
		);
	}
	if ( preg_match( '/<a\b[^>]*\bid="wpcom-preview-site-badge"[^>]*>/', $card, $link ) && preg_match( '/\bhref="([^"]*)"/', $link[0], $href ) ) {
		return array(
			'url'     => html_entity_decode( $href[1] ),
			'new_tab' => str_contains( $link[0], 'target="_blank"' ),
			'counted' => false,
		);
	}
	return null;
}

/**
 * WordPress Remix's page for the copy. It takes the copy only from the preview's own host, and the
 * share link lets whoever opens the preview from there see it.
 *
 * @return string The page's link, or '' when the preview carries no copy.
 */
function remix_url() {
	$remix = links()['remix'];
	if ( '' === $remix || ! file_exists( COPY ) ) {
		return '';
	}
	$share   = function_exists( 'A8C\FSE\Coming_soon\get_share_code' ) ? \A8C\FSE\Coming_soon\get_share_code() : '';
	$preview = $share ? add_query_arg( 'share', rawurlencode( $share ), home_url( '/' ) ) : home_url( '/' );
	return add_query_arg(
		array(
			'blueprint' => rawurlencode( add_query_arg( 'v', filemtime( COPY ), plugins_url( 'remix.zip', __FILE__ ) ) ),
			'preview'   => rawurlencode( $preview ),
			'title'     => rawurlencode( mb_substr( wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES ), 0, 200 ) ),
		),
		$remix
	);
}

/**
 * Prints the bar on the front end of an unlaunched preview, and removes the plugin once the site is
 * launched.
 */
function print_bar() {
	if ( ! is_preview() || is_admin() || is_embed() || is_feed() || is_customize_preview() || wp_is_json_request() ) {
		return;
	}
	if ( 'unlaunched' !== \Private_Site\site_launch_status() ) {
		// The site's own options can say public before the import is over: only WordPress.com knows
		// the site was launched.
		if ( 'launched' === \Private_Site\fetch_option_from_wpcom( 'launch-status' ) ) {
			\WP_Studio\remove();
		}
		return;
	}
	$href = remix_url();
	if ( '' === $href ) {
		$href = links()['href'];
	}
	$launch = launch();
	wp_enqueue_script( 'wp-studio-preview-bar', plugins_url( 'bar.js', __FILE__ ), array(), \WP_Studio\VERSION, true );
	require __DIR__ . '/bar.php';
}
// Before WordPress.com's card, so it can take its place.
add_action( 'wp_footer', __NAMESPACE__ . '\print_bar', 9 );

// A preview's update leaves the files it no longer carries, so a copy goes once the preview has none.
add_action(
	'init',
	function () {
		if ( is_preview() && '' === links()['remix'] && file_exists( COPY ) ) {
			wp_delete_file( COPY );
		}
	}
);
