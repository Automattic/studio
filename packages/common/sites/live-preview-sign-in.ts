import { z } from 'zod';
import { runCliCommand, type ExecuteCliCommand } from '@studio/common/lib/cli-process';
import type { LiveSiteAccess } from '@studio/providers';

export const LIVE_PREVIEW_SIGNED_IN = 'signed-in';

const previewCookieSchema = z.object( {
	name: z.string().min( 1 ),
	value: z.string().min( 1 ),
	path: z.string().min( 1 ),
	expiration: z.number().int().positive(),
} );

export const livePreviewSignInSchema = z.object( {
	url: z.string().url(),
	cookies: z.array( previewCookieSchema ).min( 1 ),
} );

export type LivePreviewSignIn = z.infer< typeof livePreviewSignInSchema >;

// Signs in as the site's first administrator, with a session that lasts two days.
const SIGN_IN = `$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'fields' => 'ID' ) );
if ( ! $admins ) {
	WP_CLI::error( 'The site has no administrator to sign in as.' );
}
$user = (int) $admins[0];
$expiration = time() + 2 * DAY_IN_SECONDS;
$token = WP_Session_Tokens::get_instance( $user )->create( $expiration );
$secure = 'https' === wp_parse_url( home_url(), PHP_URL_SCHEME );
$cookies = array();
foreach ( array_unique( array( ADMIN_COOKIE_PATH, PLUGINS_COOKIE_PATH ) ) as $path ) {
	$cookies[] = array(
		'name' => $secure ? SECURE_AUTH_COOKIE : AUTH_COOKIE,
		'value' => wp_generate_auth_cookie( $user, $expiration, $secure ? 'secure_auth' : 'auth', $token ),
		'path' => $path ? $path : '/',
		'expiration' => $expiration,
	);
}
$cookies[] = array(
	'name' => LOGGED_IN_COOKIE,
	'value' => wp_generate_auth_cookie( $user, $expiration, 'logged_in', $token ),
	'path' => COOKIEPATH ? COOKIEPATH : '/',
	'expiration' => $expiration,
);
echo wp_json_encode( array( 'url' => home_url( '/' ), 'cookies' => $cookies ) );`;

/**
 * Session cookies that sign a browser in to a live site as its administrator. Private and
 * coming-soon sites show their pages to signed-in members only, and WordPress.com login cannot
 * finish inside Studio's preview.
 */
export async function mintLivePreviewSignIn( live: LiveSiteAccess ): Promise< LivePreviewSignIn > {
	const { exitCode, stdout, stderr } = await live.wpCli( [ 'eval', SIGN_IN ] );
	if ( exitCode !== 0 ) {
		throw new Error( stderr.trim() || stdout.trim() || 'The site could not be signed in to.' );
	}
	return livePreviewSignInSchema.parse( JSON.parse( stdout.trim().split( '\n' ).pop()! ) );
}

/**
 * Asks the CLI for a live site's preview session. Resolves null when the site can't be reached
 * that way, such as a WordPress.com plan without SSH.
 */
export async function signInLivePreview(
	execute: ExecuteCliCommand,
	remoteSite: string
): Promise< LivePreviewSignIn | null > {
	return runCliCommand(
		execute,
		[ 'code', 'preview-sign-in', remoteSite ],
		livePreviewSignInSchema.nullable()
	);
}
