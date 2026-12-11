/**
 * The front page as a visitor sees it once the user switches to a theme style
 * variation, before they do. The Site Editor's Styles saves a variation it
 * offers as the site's Global Styles, its settings and styles in place of the
 * user's (the style variations of @wordpress/edit-site's global styles), and
 * WordPress merges those over the theme's (WP_Theme_JSON_Resolver::get_merged_data()
 * in wp-includes/class-wp-theme-json-resolver.php). The page is rendered with
 * the variation as that data, through the user data filter, so nothing is saved.
 */
import { RESOLVE_TEMPLATE } from '@studio/agent/node/front-page-render';
import { openPage } from '@studio/agent/node/pages';
import { pageContrast } from '@studio/agent/node/tools/page-layout';
import { printedJson, wpRead } from '@studio/agent/node/tools/utils';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';

const RENDER = ( file: string ) => `
$variation = wp_json_file_decode( ${ JSON.stringify( file ) }, array( 'associative' => true ) );
add_filter( 'wp_theme_json_data_user', function () use ( $variation ) {
	return new WP_Theme_JSON_Data( array(
		'version'  => $variation['version'] ?? WP_Theme_JSON::LATEST_SCHEMA,
		'settings' => $variation['settings'] ?? array(),
		'styles'   => $variation['styles'] ?? array(),
	), 'custom' );
}, PHP_INT_MAX );
WP_Theme_JSON_Resolver::clean_cached_data();
wp_clean_theme_json_cache();
$_SERVER['REQUEST_URI'] = '/';
wp();
${ RESOLVE_TEMPLATE }
ob_start();
include ABSPATH . WPINC . '/template-canvas.php';
echo 'VARIATION_PAGE=' . wp_json_encode( array( 'html' => ob_get_clean(), 'home' => untrailingslashit( home_url() ) ) ) . "\\n";`;

/**
 * The text the front page leaves under the contrast WCAG asks for when the
 * theme style variation in \`file\` is the site's Global Styles, as
 * take_screenshot reports it of the live page; undefined when the page
 * renders no text to measure.
 */
export async function styleVariationContrast(
	host: StudioAgentHost,
	site: HostSite,
	file: string
): Promise< string[] | undefined > {
	const { html, home } = printedJson< { html: string; home: string } >(
		await wpRead( host, site, RENDER( file ) ),
		'VARIATION_PAGE='
	);
	// The page's urls at the address the site runs on, which a WordPress run
	// outside its server can name by another (the home option), and the page
	// served there, as a visitor gets it.
	const origin = new URL( site.url ).origin;
	const page = await openPage(
		{ html: html.split( home ).join( origin ), at: `${ origin }/` },
		{ viewport: { width: 1280, height: 800 } }
	);
	try {
		const text = await page.evaluate( () => document.body?.innerText.trim() ?? '' );
		return text ? await pageContrast( page ) : undefined;
	} finally {
		await page.close().catch( () => {} );
	}
}
