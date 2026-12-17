import { PREVIEW_SHORTCUTS_SCRIPT } from '@studio/common/lib/preview-shortcuts-script';

export const STARTER_SNIPPET_NAME = 'WordPress Studio';

/**
 * The one snippet the app puts on a starter site, through the Code Snippets plugin's REST API:
 * everything else the app and its agent do there goes through the site's MCP server.
 *
 * - It exposes WordPress's and the AI plugin's abilities to MCP, which keeps abilities private
 *   unless they say otherwise, and adds Studio's own: a request to any REST route as the signed-in
 *   user, PHP run once, and the site's snippets, which is how the agent adds code that stays.
 * - It lets the app frame the site, signed in, as the preview plugin does on a site the app
 *   reaches over SSH, with the one-time token made by an ability rather than by WP-CLI.
 *
 * Code Snippets runs it on every request, from `plugins_loaded`, without the opening PHP tag.
 */
export const STARTER_SNIPPET = `
if ( ! function_exists( 'studio_mcp_expose' ) ) {

function studio_mcp_expose( $args, $name ) {
	if ( preg_match( '#^(core|ai|studio)/#', $name ) && 'studio/preview-sign-in' !== $name ) {
		$args['meta'] = $args['meta'] ?? array();
		$args['meta']['mcp'] = array_merge( $args['meta']['mcp'] ?? array(), array( 'public' => true ) );
	}
	return $args;
}
add_filter( 'wp_register_ability_args', 'studio_mcp_expose', 10, 2 );

function studio_mcp_admin() {
	return current_user_can( 'manage_options' );
}

function studio_mcp_snippet_fields( $snippet ) {
	return array(
		'id'          => (int) $snippet->id,
		'name'        => $snippet->name,
		'description' => wp_strip_all_tags( (string) $snippet->desc ),
		'scope'       => $snippet->scope,
		'active'      => (bool) $snippet->active,
		'code'        => $snippet->code,
	);
}

add_action(
	'wp_abilities_api_categories_init',
	function () {
		wp_register_ability_category(
			'studio',
			array(
				'label'       => 'WordPress Studio',
				'description' => 'What WordPress Studio changes the site with: REST requests, PHP and snippets.',
			)
		);
	}
);

add_action(
	'wp_abilities_api_init',
	function () {
		$public = array(
			'show_in_rest' => true,
			'mcp'          => array( 'public' => true ),
		);

		wp_register_ability(
			'studio/rest-request',
			array(
				'label'               => 'REST request',
				'description'         => 'Makes a request to any route of this site\\'s REST API, as the signed-in administrator, inside WordPress (no HTTP): posts, pages, templates and template parts (wp/v2/templates), global styles (wp/v2/global-styles), navigation menus (wp/v2/navigation), media, settings (wp/v2/settings), plugins, themes, users. GET / for the routes there are. Returns the status and the response data.',
				'category'            => 'studio',
				'input_schema'        => array(
					'type'       => 'object',
					'properties' => array(
						'method' => array( 'type' => 'string', 'enum' => array( 'GET', 'POST', 'PUT', 'PATCH', 'DELETE' ), 'default' => 'GET' ),
						'path'   => array( 'type' => 'string', 'description' => 'The route, such as /wp/v2/pages or /wp/v2/pages/12.' ),
						'params' => array( 'type' => 'object', 'description' => 'Query parameters.' ),
						'body'   => array( 'type' => 'object', 'description' => 'The JSON body.' ),
					),
					'required'   => array( 'path' ),
				),
				'execute_callback'    => function ( $input ) {
					$request = new WP_REST_Request( strtoupper( $input['method'] ?? 'GET' ), '/' . ltrim( $input['path'], '/' ) );
					if ( ! empty( $input['params'] ) ) {
						$request->set_query_params( (array) $input['params'] );
					}
					if ( ! empty( $input['body'] ) ) {
						$request->set_header( 'Content-Type', 'application/json' );
						$request->set_body( wp_json_encode( $input['body'] ) );
					}
					$response = rest_do_request( $request );
					return array(
						'status' => $response->get_status(),
						'data'   => rest_get_server()->response_to_data( $response, false ),
					);
				},
				'permission_callback' => 'studio_mcp_admin',
				'meta'                => array_merge( $public, array( 'annotations' => array( 'readonly' => false, 'destructive' => true ) ) ),
			)
		);

		wp_register_ability(
			'studio/run-php',
			array(
				'label'               => 'Run PHP',
				'description'         => 'Runs PHP once, with WordPress loaded, as the signed-in administrator, and returns what it printed and returned. For a question no REST route answers, or a change made once. Code that must run on every request (hooks, filters, block styles, custom post types) goes in a snippet instead. No opening PHP tag.',
				'category'            => 'studio',
				'input_schema'        => array(
					'type'       => 'object',
					'properties' => array( 'code' => array( 'type' => 'string' ) ),
					'required'   => array( 'code' ),
				),
				'execute_callback'    => function ( $input ) {
					ob_start();
					try {
						$result = eval( $input['code'] );
						$error  = null;
					} catch ( Throwable $thrown ) {
						$result = null;
						$error  = get_class( $thrown ) . ': ' . $thrown->getMessage() . ' on line ' . $thrown->getLine();
					}
					$output = ob_get_clean();
					return array(
						'output' => mb_substr( (string) $output, 0, 20000 ),
						'result' => null === $result ? null : mb_substr( var_export( $result, true ), 0, 20000 ),
						'error'  => $error,
					);
				},
				'permission_callback' => 'studio_mcp_admin',
				'meta'                => array_merge( $public, array( 'annotations' => array( 'readonly' => false, 'destructive' => true ) ) ),
			)
		);

		wp_register_ability(
			'studio/list-snippets',
			array(
				'label'               => 'List snippets',
				'description'         => 'Lists the Code Snippets snippets on the site, with their code. The one named WordPress Studio is the app\\'s own: leave it as it is.',
				'category'            => 'studio',
				'input_schema'        => array( 'type' => 'object', 'properties' => new stdClass() ),
				'execute_callback'    => function () {
					return array( 'snippets' => array_map( 'studio_mcp_snippet_fields', \\Code_Snippets\\get_snippets() ) );
				},
				'permission_callback' => 'studio_mcp_admin',
				'meta'                => array_merge( $public, array( 'annotations' => array( 'readonly' => true ) ) ),
			)
		);

		wp_register_ability(
			'studio/save-snippet',
			array(
				'label'               => 'Save snippet',
				'description'         => 'Creates a Code Snippets snippet, or changes the one with \`id\`: PHP that runs on every request (scope global, admin or front-end), CSS (site-css) or JavaScript (site-head-js, site-footer-js). This is how code stays on the site: hooks, filters, custom post types, block styles and patterns, shortcodes, and new abilities (register them on wp_abilities_api_init, in the studio category, with meta.mcp.public true; they show up for the next turn). No opening PHP tag. A PHP snippet that fails is turned off and the error returned.',
				'category'            => 'studio',
				'input_schema'        => array(
					'type'       => 'object',
					'properties' => array(
						'id'          => array( 'type' => 'integer' ),
						'name'        => array( 'type' => 'string' ),
						'description' => array( 'type' => 'string' ),
						'code'        => array( 'type' => 'string' ),
						'scope'       => array( 'type' => 'string', 'enum' => array( 'global', 'admin', 'front-end', 'site-css', 'site-head-js', 'site-footer-js' ), 'default' => 'global' ),
						'active'      => array( 'type' => 'boolean', 'default' => true ),
					),
					'required'   => array( 'name', 'code' ),
				),
				'execute_callback'    => function ( $input ) {
					$fields = array(
						'name'  => $input['name'],
						'desc'  => $input['description'] ?? '',
						'code'  => $input['code'],
						'scope' => $input['scope'] ?? 'global',
					);
					if ( ! empty( $input['id'] ) ) {
						$fields['id'] = (int) $input['id'];
					}
					$saved = \\Code_Snippets\\save_snippet( new \\Code_Snippets\\Snippet( $fields ) );
					$id    = is_object( $saved ) ? (int) $saved->id : (int) $saved;
					if ( ! $id ) {
						return new WP_Error( 'studio_snippet_not_saved', 'The snippet was not saved.' );
					}
					if ( $input['active'] ?? true ) {
						$result = \\Code_Snippets\\activate_snippet( $id );
						if ( is_string( $result ) ) {
							return new WP_Error( 'studio_snippet_failed', $result );
						}
					} else {
						\\Code_Snippets\\deactivate_snippet( $id );
					}
					return studio_mcp_snippet_fields( \\Code_Snippets\\get_snippet( $id ) );
				},
				'permission_callback' => 'studio_mcp_admin',
				'meta'                => array_merge( $public, array( 'annotations' => array( 'readonly' => false, 'destructive' => false ) ) ),
			)
		);

		wp_register_ability(
			'studio/delete-snippet',
			array(
				'label'               => 'Delete snippet',
				'description'         => 'Deletes the Code Snippets snippet with \`id\`.',
				'category'            => 'studio',
				'input_schema'        => array(
					'type'       => 'object',
					'properties' => array( 'id' => array( 'type' => 'integer' ) ),
					'required'   => array( 'id' ),
				),
				'execute_callback'    => function ( $input ) {
					return array( 'deleted' => (bool) \\Code_Snippets\\delete_snippet( (int) $input['id'] ) );
				},
				'permission_callback' => 'studio_mcp_admin',
				'meta'                => array_merge( $public, array( 'annotations' => array( 'readonly' => false, 'destructive' => true ) ) ),
			)
		);

		// The app's, through the REST API, not the agent's.
		wp_register_ability(
			'studio/preview-sign-in',
			array(
				'label'               => 'Preview sign-in',
				'description'         => 'Makes the one-time token that signs WordPress Studio\\'s preview in to the site.',
				'category'            => 'studio',
				'input_schema'        => array(
					'type'       => 'object',
					'properties' => array( 'origin' => array( 'type' => 'string' ) ),
					'required'   => array( 'origin' ),
				),
				'execute_callback'    => function ( $input ) {
					if ( ! preg_match( '#^https?://[a-z0-9.:-]+$#', $input['origin'] ) ) {
						return new WP_Error( 'studio_bad_origin', 'That app cannot show the site.' );
					}
					$token = wp_generate_password( 48, false );
					update_option( 'studio_live_sign_in', array( 'hash' => hash( 'sha256', $token ), 'user' => get_current_user_id(), 'origin' => $input['origin'], 'expires' => time() + 2 * MINUTE_IN_SECONDS ), false );
					return array( 'url' => add_query_arg( 'studio_live_sign_in', $token, home_url( '/' ) ) );
				},
				'permission_callback' => 'studio_mcp_admin',
				'meta'                => array( 'show_in_rest' => true, 'mcp' => array( 'public' => false ) ),
			)
		);
	}
);

function studio_live_cookie( $name, $value, $path ) {
	header( sprintf( 'Set-Cookie: %s=%s; Path=%s; Secure; HttpOnly; SameSite=None; Partitioned', $name, rawurlencode( $value ), $path ), false );
}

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

// Code Snippets runs this from plugins_loaded, where the preview plugin hooks in.
if ( isset( $_GET['studio_live_sign_in'] ) ) {
	studio_live_sign_in();
}
$studio_live_app = studio_live_app();
if ( $studio_live_app ) {
	remove_action( 'login_init', 'send_frame_options_header' );
	add_action(
		'admin_init',
		function () {
			remove_action( 'admin_init', 'send_frame_options_header' );
		},
		9
	);
	header( 'Content-Security-Policy: frame-ancestors ' . $studio_live_app );
	add_filter( 'wpcom_preview_site_badge', fn() => 'studio_cloud' );
	foreach ( array( 'wp_head', 'admin_head', 'login_head' ) as $hook ) {
		add_action( $hook, 'studio_live_script' );
	}
}

}
`;
