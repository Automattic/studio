<?php
/**
 * Static export driver, loaded with `wp --require=<staging dir>/static-export.php studio-static-export`.
 *
 * The staging directory, inside the site folder, holds this
 * file, a copy of the Simply Static plugin, a copy of the site database and `config.json`.
 * Simply Static is loaded from there instead of being installed in the site, and its state
 * (options, crawl table, cron events) goes to the database copy, so the site is left untouched.
 * Pages are fetched over HTTP from the running site, which serves the real database.
 */

$studio_static_config = json_decode( file_get_contents( __DIR__ . '/config.json' ), true );

define( 'DB_DIR', __DIR__ . '/' );
define( 'DB_FILE', $studio_static_config['databaseFile'] );

// The stored home/siteurl can differ from the URL the site is served on (e.g. after the
// site folder was copied), and Simply Static crawls and rewrites based on home_url().
$studio_static_source_url = rtrim( $studio_static_config['sourceUrl'], '/' );
WP_CLI::add_wp_hook(
	'pre_option_home',
	function () use ( $studio_static_source_url ) {
		return $studio_static_source_url;
	}
);
WP_CLI::add_wp_hook(
	'pre_option_siteurl',
	function () use ( $studio_static_source_url ) {
		return $studio_static_source_url;
	}
);

WP_CLI::add_wp_hook(
	'muplugins_loaded',
	function () {
		// Settings the site saved for its own Simply Static (origin URL, server cron, ...) would
		// change the export. This clears them in the database copy only.
		delete_option( 'simply-static' );
		require_once __DIR__ . '/simply-static/simply-static.php';
	}
);

// Keep Simply Static's working copy out of the site's uploads folder. Set on every read, since
// it creates its temporary folder while booting, before the export command runs.
function studio_static_temp_files_dir( $options ) {
	return array_merge( is_array( $options ) ? $options : array(), array( 'temp_files_dir' => __DIR__ . '/temp/' ) );
}
WP_CLI::add_wp_hook( 'option_simply-static', 'studio_static_temp_files_dir' );
WP_CLI::add_wp_hook( 'default_option_simply-static', 'studio_static_temp_files_dir' );

// Tells the site's preview bridge to stay out of the exported pages.
WP_CLI::add_wp_hook(
	'ss_remote_get_args',
	function ( $args ) {
		$args['headers'] = array_merge( isset( $args['headers'] ) ? (array) $args['headers'] : array(), array( 'X-Studio-Static-Export' => '1' ) );
		return $args;
	}
);

// Run the job queue inline in this process instead of through loopback requests.
WP_CLI::add_wp_hook( 'wp_archive_creation_job_loopback_available', '__return_false' );
// GET_LOCK()/IS_USED_LOCK() don't exist on SQLite, and this process is the only worker.
WP_CLI::add_wp_hook( 'wp_archive_creation_job_use_database_lock', '__return_false' );

// `cite` attributes (blockquote, q, del, ins) point at sources, not pages of the site, and
// relative ones were followed from every archive page, multiplying bogus URLs.
WP_CLI::add_wp_hook(
	'ss_match_tags',
	function ( $match_tags ) {
		foreach ( array( 'blockquote', 'del', 'ins', 'q' ) as $tag ) {
			$match_tags[ $tag ] = array_values( array_diff( $match_tags[ $tag ] ?? array(), array( 'cite' ) ) );
		}
		return $match_tags;
	}
);

// Simply Static copies assets from disk rather than requesting them, and refuses the ones that
// resolve outside the site folder, such as the files of a symlinked theme or plugin. It reads the
// list of asset extensions at the start of each fetch, right after `ss_find_excludable`: an empty
// list for that one read makes it request the file from the running site, like a page.
$studio_static_request_asset = false;
WP_CLI::add_wp_hook(
	'ss_find_excludable',
	function ( $excludable, $static_page ) use ( &$studio_static_request_asset ) {
		$studio_static_request_asset = false;
		$studio_static_request_asset = false === $excludable
			&& \Simply_Static\Util::is_local_asset_url( $static_page->url )
			&& is_wp_error( \Simply_Static\Util::resolve_local_asset_path( $static_page->url ) );
		return $excludable;
	},
	PHP_INT_MAX,
	2
);

WP_CLI::add_wp_hook(
	'simply_static_allowed_local_asset_extensions',
	function ( $extensions ) use ( &$studio_static_request_asset ) {
		if ( $studio_static_request_asset ) {
			$studio_static_request_asset = false;
			return array();
		}
		// Simply Static's list misses AVIF, so AVIF images were never exported.
		return array_merge( $extensions, array( 'avif' ) );
	}
);

// Simply Static refuses to fetch, and mangles when rewriting, URLs with dot segments such
// as Jetpack's `jetpack-forms/src/../dist/...` stylesheets.
function studio_static_resolve_dot_segments( $url ) {
	$path = wp_parse_url( $url, PHP_URL_PATH );
	if ( ! $path || ! preg_match( '#(^|/)\.\.?(/|$)#', $path ) ) {
		return $url;
	}
	$segments = array();
	foreach ( explode( '/', $path ) as $segment ) {
		if ( '..' === $segment ) {
			array_pop( $segments );
		} elseif ( '.' !== $segment ) {
			$segments[] = $segment;
		}
	}
	return str_replace( $path, implode( '/', $segments ), $url );
}
WP_CLI::add_wp_hook( 'simply_static_extracted_url', 'studio_static_resolve_dot_segments' );
WP_CLI::add_wp_hook( 'simply_static_pre_converted_url', 'studio_static_resolve_dot_segments' );

// Import map entries are rewritten but never queued, so modules that are only loaded
// dynamically (e.g. the Interactivity API router) would be missing from the export.
WP_CLI::add_wp_hook(
	'simply_static_decoded_urls_in_script',
	function ( $text, $static_page ) {
		$importmap = json_decode( $text, true );
		foreach ( (array) ( $importmap['imports'] ?? array() ) as $url ) {
			if ( ! is_string( $url ) || ! \Simply_Static\Util::is_local_url( $url ) ) {
				continue;
			}
			$module = \Simply_Static\Page::query()->find_or_create_by( 'url', \Simply_Static\Util::remove_params_and_fragment( $url ) );
			if ( null === $module->found_on_id ) {
				$module->found_on_id = $static_page->id;
				$module->save();
			}
		}
		return $text;
	},
	10,
	2
);

// Pages and their styles use root-relative URLs, so they keep working when the address they are
// hosted at changes: browsers refuse fonts from another origin, even one that redirects back.
// Feeds, sitemaps and text files are read outside of the site and need the full address.
$studio_static_current_page = null;
$studio_static_set_page     = function ( $value, $static_page ) use ( &$studio_static_current_page ) {
	$studio_static_current_page = $static_page;
	return $value;
};
$studio_static_clear_page   = function ( $value = null ) use ( &$studio_static_current_page ) {
	$studio_static_current_page = null;
	return $value;
};
WP_CLI::add_wp_hook( 'ss_find_excludable', $studio_static_set_page, 10, 2 );
// The 404 page is fetched by a task of its own, without the hook above.
WP_CLI::add_wp_hook( 'simply_static_relative_filename', $studio_static_set_page, 10, 2 );
// Sitemaps of SEO plugins are rewritten between pages and tasks.
WP_CLI::add_wp_hook( 'ss_finished_fetching_pages', $studio_static_clear_page, 1 );
WP_CLI::add_wp_hook( 'simply_static_class_name', $studio_static_clear_page );

WP_CLI::add_wp_hook(
	'ss_get_option_destination_url_type',
	function ( $type ) use ( &$studio_static_current_page ) {
		foreach ( array( 'html', 'css', 'json' ) as $page_type ) {
			if ( $studio_static_current_page && $studio_static_current_page->is_type( $page_type ) ) {
				return 'relative';
			}
		}
		return $type;
	}
);

// Social networks read these tags without resolving relative URLs.
WP_CLI::add_wp_hook(
	'ss_dom_before_save',
	function ( $dom ) use ( $studio_static_config ) {
		if ( empty( $studio_static_config['destinationUrl'] ) || ! $dom instanceof DOMDocument ) {
			return $dom;
		}
		foreach ( $dom->getElementsByTagName( 'meta' ) as $meta ) {
			$name = $meta->getAttribute( 'property' ) ?: $meta->getAttribute( 'name' );
			if ( preg_match( '/^(og|twitter):/', $name ) && preg_match( '#^/(?!/)#', $meta->getAttribute( 'content' ) ) ) {
				$meta->setAttribute( 'content', untrailingslashit( $studio_static_config['destinationUrl'] ) . $meta->getAttribute( 'content' ) );
			}
		}
		return $dom;
	},
	1
);

function studio_static_additional_urls() {
	// Only referenced from the inline emoji settings JSON, which isn't crawled.
	$urls = array( includes_url( 'js/wp-emoji-release.min.js' ) );
	$sitemaps = wp_sitemaps_get_server();
	if ( $sitemaps->sitemaps_enabled() ) {
		$urls[] = home_url( '/wp-sitemap.xml' );
		// The index can point at a production domain, which the crawler doesn't follow.
		foreach ( $sitemaps->registry->get_providers() as $provider ) {
			foreach ( $provider->get_sitemap_type_data() as $type ) {
				for ( $page = 1; $page <= $type['pages']; $page++ ) {
					$urls[] = $provider->get_sitemap_url( $type['name'], $page );
				}
			}
		}
	}
	return $urls;
}

WP_CLI::add_command(
	'studio-static-export',
	function () use ( $studio_static_config ) {
		$options = \Simply_Static\Options::instance();
		$options
			->set( 'delivery_method', 'local' )
			->set( 'local_dir', __DIR__ . '/output/' )
			->set( 'clear_directory_before_export', true )
			->set( 'generate_404', true )
			->set( 'add_feeds', true )
			// Smart crawl only exports pages its crawlers know about (no date archive
			// pagination, attachment pages, ...) and copies all of wp-includes. Following
			// links from the home page and the sitemap covers every reachable page instead.
			->set( 'smart_crawl', false )
			// Admin and login pages, but not the static assets some front-end pages load
			// from wp-admin (e.g. the password strength meter). Lines wrapped in / are regexes.
			->set( 'urls_to_exclude', implode( "\n", array( '/\/wp-admin\/(?:[^?#]*\.php)?(?:[?#]|$)/', '/wp-login.php', '/xmlrpc.php' ) ) )
			->set( 'additional_urls', implode( "\n", studio_static_additional_urls() ) );

		$options->set( 'relative_path', '' );
		$destination = wp_parse_url( $studio_static_config['destinationUrl'] ?? '' );
		if ( ! empty( $destination['host'] ) ) {
			$options
				->set( 'destination_url_type', 'absolute' )
				->set( 'destination_scheme', $destination['scheme'] . '://' )
				->set( 'destination_host', $destination['host'] . ( isset( $destination['port'] ) ? ':' . $destination['port'] : '' ) );
		} else {
			$options->set( 'destination_url_type', 'relative' );
		}
		$options->save();

		// The queue runs inline from a shutdown function once this command returns.
		add_action(
			'ss_completed',
			function ( $status, $message = '' ) {
				if ( 'success' !== $status ) {
					WP_CLI::error( 'Static export failed: ' . $message, false );
					exit( 1 );
				}
				// Pages and files that could not be fetched are left out of a successful export. Simply
				// Static also queues, and never fetches, the path of the feed redirect file it writes.
				$skipped = \Simply_Static\Page::query()->where( "error_message IS NOT NULL AND url LIKE 'http%'" )->find();
				file_put_contents( __DIR__ . '/skipped.json', wp_json_encode( wp_list_pluck( $skipped, 'url' ) ) );
				WP_CLI::success( 'Static export complete.' );
			},
			10,
			2
		);

		if ( ! \Simply_Static\Plugin::instance()->run_static_export( 0, 'export' ) ) {
			WP_CLI::error( 'Could not start the static export.' );
		}
	}
);
