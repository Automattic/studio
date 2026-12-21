import { PREVIEW_SHORTCUTS_SCRIPT } from '@studio/common/lib/preview-shortcuts-script';
import pluginSource from '../../../apps/wordpress-plugin/studio-live-preview.php?raw';
import type { LiveSiteAccess } from '@studio/providers';

const PLUGIN_FOLDER = 'studio-live-preview';
const PREVIEW_PLUGIN = `${ PLUGIN_FOLDER }/studio-live-preview.php`;

// The oldest copy of the plugin whose bridge this app can drive. A site may have a newer one.
export const MIN_PLUGIN_VERSION = '1.2.0';

export const pluginVersion = ( source: string ) =>
	/^[\s*]*Version:\s*(\S+)/m.exec( source )?.[ 1 ] ?? '0';

function isOlder( version: string, than: string ) {
	const [ a, b ] = [ version, than ].map( ( v ) =>
		v.split( '.' ).map( ( n ) => Number( n ) || 0 )
	);
	const i = b.findIndex( ( n, index ) => ( a[ index ] ?? 0 ) !== n );
	return i !== -1 && ( a[ i ] ?? 0 ) < b[ i ];
}

// Installs the plugin that signs the preview in, unless the site has a copy this app can drive.
async function installPlugin( site: LiveSiteAccess ) {
	const folder = `${ site.path }/wp-content/plugins/${ PLUGIN_FOLDER }`;
	const installed = await site.files
		.read( `${ folder }/studio-live-preview.php` )
		.then( ( content ) => pluginVersion( new TextDecoder().decode( content ) ) )
		.catch( () => '0' );
	if ( ! isOlder( installed, MIN_PLUGIN_VERSION ) ) {
		return;
	}
	// The main file goes last, so a copy cut short keeps its old version and is replaced next time.
	await site.files.write( `${ folder }/js/bridge.js`, PREVIEW_SHORTCUTS_SCRIPT );
	await site.files.write( `${ folder }/studio-live-preview.php`, pluginSource );
}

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
 * The address that signs the app at `origin` in to the site, once and within two minutes. An app
 * that frames the site loads it in a frame, since the browser keeps the session for the page that
 * frames the site; one that shows the site itself, such as the Desktop app's webview, leaves
 * `origin` out and loads it there.
 */
export async function previewSignInUrl(
	site: LiveSiteAccess,
	origin = new URL( site.url ).origin
): Promise< string > {
	if ( ! /^https?:\/\/[a-z0-9.:-]+$/.test( origin ) ) {
		throw new Error( `${ origin } can't show the site.` );
	}
	await installPlugin( site );
	const { exitCode, stdout, stderr } = await site.wpCli( [ 'eval', mint( origin ) ] );
	if ( exitCode !== 0 ) {
		throw new Error( stderr.trim() || stdout.trim() || 'The site could not be signed in to.' );
	}
	const url = new URL( site.url );
	url.searchParams.set( 'studio_live_sign_in', stdout.trim().split( '\n' ).pop()! );
	return url.href;
}
