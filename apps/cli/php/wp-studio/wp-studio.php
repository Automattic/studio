<?php
/**
 * Plugin Name: WordPress Studio
 * Plugin URI: https://wordpress.studio/
 * Description: Features WordPress Studio adds to the sites it makes, such as the bar on its WordPress.com previews. Removes itself from a site where none of them apply.
 * Version: 1.0.1
 * Requires at least: 6.4
 * Requires PHP: 7.4
 * Author: WordPress Studio
 * License: GPLv2 or later
 * Update URI: false
 *
 * @package WP_Studio
 */

namespace WP_Studio;

defined( 'ABSPATH' ) || exit;

const VERSION = '1.0.1';

require_once __DIR__ . '/preview/preview.php';

/**
 * Deactivates the plugin and deletes its folder.
 */
function remove() {
	require_once ABSPATH . 'wp-admin/includes/plugin.php';
	require_once ABSPATH . 'wp-admin/includes/file.php';
	deactivate_plugins( plugin_basename( __FILE__ ), true );
	delete_option( Preview\OPTION );
	global $wp_filesystem;
	if ( WP_Filesystem() ) {
		$wp_filesystem->delete( __DIR__, true );
	}
}

// For now it only serves WordPress.com previews, so anywhere else, such as a site pulled back from
// one into WordPress Studio, it goes.
add_action(
	'init',
	function () {
		if ( ! Preview\is_preview() ) {
			remove();
		}
	}
);
