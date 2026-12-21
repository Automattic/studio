<?php
/**
 * Plugin Name: WordPress Studio preview
 * Plugin URI: https://developer.wordpress.com/studio/
 * Description: Shows this site in WordPress Studio, beside its chats.
 * Version: 1.1.0
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * Author: Automattic
 * License: GPLv2 or later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: studio-live-preview
 *
 * Lets WordPress Studio show the site signed in: it swaps a one-time token, which only WP-CLI on
 * the server can make, for a session whose cookies the browser keeps for the app alone, and lets
 * the app that asked, and no other page, frame the site.
 */

defined( 'ABSPATH' ) || exit;

function studio_live_cookie( $name, $value, $path ) {
	header( sprintf( 'Set-Cookie: %s=%s; Path=%s; Secure; HttpOnly; SameSite=None; Partitioned', $name, rawurlencode( $value ), $path ), false );
}

// The app this browser was signed in for.
function studio_live_app() {
	$parts = explode( '|', (string) ( $_COOKIE['studio_live_app'] ?? '' ), 2 );
	return 2 === count( $parts ) && hash_equals( wp_hash( $parts[0] ), $parts[1] ) ? $parts[0] : null;
}

function studio_live_sign_in() {
	$pending = get_option( 'studio_live_sign_in' );
	$token   = (string) wp_unslash( $_GET['studio_live_sign_in'] );
	if ( ! is_array( $pending ) || $pending['expires'] < time() || ! hash_equals( $pending['hash'], hash( 'sha256', $token ) ) ) {
		status_header( 403 );
		exit;
	}
	delete_option( 'studio_live_sign_in' );
	$user       = (int) $pending['user'];
	$expiration = time() + 2 * DAY_IN_SECONDS;
	$session    = WP_Session_Tokens::get_instance( $user )->create( $expiration );
	$auth       = wp_generate_auth_cookie( $user, $expiration, 'secure_auth', $session );
	foreach ( array_unique( array( PLUGINS_COOKIE_PATH, ADMIN_COOKIE_PATH ) ) as $path ) {
		studio_live_cookie( SECURE_AUTH_COOKIE, $auth, $path );
	}
	studio_live_cookie( LOGGED_IN_COOKIE, wp_generate_auth_cookie( $user, $expiration, 'logged_in', $session ), COOKIEPATH );
	studio_live_cookie( 'studio_live_app', $pending['origin'] . '|' . wp_hash( $pending['origin'] ), COOKIEPATH );
	nocache_headers();
	header( 'Content-Security-Policy: frame-ancestors ' . $pending['origin'] );
	echo '<!doctype html><title>WordPress Studio</title>';
	exit;
}

// The bridge answers the app alone: shortcuts, navigation and, through scripts it loads from the app, annotations.
function studio_live_script() {
	$bridge = __DIR__ . '/js/bridge.js';
	if ( is_readable( $bridge ) ) {
		wp_print_inline_script_tag( file_get_contents( $bridge ), array( 'data-host-origins' => studio_live_app() ) );
	}
}

add_action(
	'plugins_loaded',
	function () {
		if ( isset( $_GET['studio_live_sign_in'] ) ) {
			studio_live_sign_in();
		}
		$app = studio_live_app();
		if ( ! $app ) {
			return;
		}
		// WordPress keeps its admin and login screens out of other pages' frames: the app may show them.
		remove_action( 'login_init', 'send_frame_options_header' );
		add_action(
			'admin_init',
			function () {
				remove_action( 'admin_init', 'send_frame_options_header' );
			},
			9
		);
		header( 'Content-Security-Policy: frame-ancestors ' . $app );
		// The app has its own way to launch a site that isn't launched yet.
		add_filter( 'wpcom_preview_site_badge', fn() => 'studio_cloud' );
		foreach ( array( 'wp_head', 'admin_head', 'login_head' ) as $hook ) {
			add_action( $hook, 'studio_live_script' );
		}
	},
	0
);
