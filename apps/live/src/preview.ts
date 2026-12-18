import { PREVIEW_SHORTCUTS_SCRIPT } from '@studio/common/lib/preview-shortcuts-script';
import type { LiveSiteAccess } from '@studio/providers';

const PREVIEW_PLUGIN = 'studio-live-preview/studio-live-preview.php';

/**
 * The plugin that lets the app show a site beside its chat, signed in: it swaps a one-time token,
 * which only WP-CLI on the server can make, for a session whose cookies the browser keeps for
 * the app alone, and lets the app that asked, and no other page, frame the site.
 */
const PREVIEW_PLUGIN_SOURCE = `<?php
/**
 * Plugin Name: WordPress Studio preview
 * Description: Shows this site in WordPress Studio, beside its chats.
 * Version: 1.0.3
 */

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

function studio_live_script() {
	echo '<script>' . <<<'STUDIO_LIVE_JS'
${ PREVIEW_SHORTCUTS_SCRIPT }
STUDIO_LIVE_JS . '</script>';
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
`;

// Makes the one-time token, for the site's first administrator and the app at `origin`.
const mint = ( origin: string ) => `if ( ! function_exists( 'activate_plugin' ) ) {
	require_once ABSPATH . 'wp-admin/includes/plugin.php';
}
if ( ! is_plugin_active( '${ PREVIEW_PLUGIN }' ) ) {
	$activated = activate_plugin( '${ PREVIEW_PLUGIN }' );
	if ( is_wp_error( $activated ) ) {
		WP_CLI::error( $activated->get_error_message() );
	}
}
$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'fields' => 'ID' ) );
if ( ! $admins ) {
	WP_CLI::error( 'The site has no administrator to sign in as.' );
}
$token = wp_generate_password( 48, false );
update_option( 'studio_live_sign_in', array( 'hash' => hash( 'sha256', $token ), 'user' => (int) $admins[0], 'origin' => '${ origin }', 'expires' => time() + 2 * MINUTE_IN_SECONDS ), false );
echo $token;`;

/**
 * The address that signs the app at `origin` in to the site, once and within two minutes. The app
 * loads it in a frame, since the browser keeps the session for the page that frames the site.
 */
export async function previewSignInUrl( site: LiveSiteAccess, origin: string ): Promise< string > {
	if ( ! /^https?:\/\/[a-z0-9.:-]+$/.test( origin ) ) {
		throw new Error( `${ origin } can't show the site.` );
	}
	const file = `${ site.path }/wp-content/plugins/${ PREVIEW_PLUGIN }`;
	const current = await site.files.read( file ).catch( () => undefined );
	if ( ! current || new TextDecoder().decode( current ) !== PREVIEW_PLUGIN_SOURCE ) {
		await site.files.mkdir( file.slice( 0, file.lastIndexOf( '/' ) ) );
		await site.files.write( file, PREVIEW_PLUGIN_SOURCE );
	}
	const { exitCode, stdout, stderr } = await site.wpCli( [ 'eval', mint( origin ) ] );
	if ( exitCode !== 0 ) {
		throw new Error( stderr.trim() || stdout.trim() || 'The site could not be signed in to.' );
	}
	const url = new URL( site.url );
	url.searchParams.set( 'studio_live_sign_in', stdout.trim().split( '\n' ).pop()! );
	return url.href;
}
