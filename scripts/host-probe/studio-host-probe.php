<?php
/**
 * Plugin Name: WordPress Studio host test
 * Description: Measures what this host allows. For test sites only: delete it when the test is done.
 * Version: 0.2.0
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * Author: Automattic
 * License: GPLv2 or later
 * Update URI: false
 *
 * Answers requests from its own page in wp-admin (host-test.js). It only creates, renames and deletes
 * tables and folders of its own, named studio_probe_* and studio-probe-<random>.
 */

defined( 'ABSPATH' ) || exit;

// Lets the administrator's page make requests without cookies, for an hour.
function studio_probe_token( $user, $expires ) {
	return "$user.$expires." . hash_hmac( 'sha256', "studio-host-probe|$user|$expires", wp_salt( 'nonce' ) );
}

// Why the request isn't one from the test page, or null when it is.
function studio_probe_refusal( $body ) {
	if ( (int) ( $_SERVER['CONTENT_LENGTH'] ?? 0 ) > strlen( $body ) ) {
		return 'body_cut';
	}
	$token = (string) ( $_SERVER['HTTP_X_STUDIO_PROBE'] ?? '' );
	if ( '' === $token ) {
		return 'no_token_header';
	}
	$parts   = explode( '.', $token );
	$user    = (int) $parts[0];
	$expires = (int) ( $parts[1] ?? 0 );
	return hash_equals( studio_probe_token( $user, $expires ), $token ) && $expires > time() && user_can( $user, 'manage_options' )
		? null
		: 'bad_token';
}

function studio_probe_bytes( $setting ) {
	return wp_convert_hr_to_bytes( (string) ini_get( $setting ) );
}

function studio_probe_env() {
	global $wpdb, $wp_version;
	require_once ABSPATH . 'wp-admin/includes/file.php';
	$above = dirname( untrailingslashit( ABSPATH ) );
	return array(
		'wordpress'         => $wp_version,
		'php'               => PHP_VERSION,
		'sapi'              => PHP_SAPI,
		'server'            => $_SERVER['SERVER_SOFTWARE'] ?? '',
		'database'          => $wpdb->get_var( 'SELECT VERSION()' ),
		'https'             => is_ssl(),
		'multisite'         => is_multisite(),
		'memoryLimit'       => studio_probe_bytes( 'memory_limit' ),
		'postMaxSize'       => studio_probe_bytes( 'post_max_size' ),
		'uploadMaxFilesize' => studio_probe_bytes( 'upload_max_filesize' ),
		'maxExecutionTime'  => (int) ini_get( 'max_execution_time' ),
		'canExtendTime'     => function_exists( 'set_time_limit' ) && @set_time_limit( 60 ),
		'maxAllowedPacket'  => (int) $wpdb->get_var( 'SELECT @@max_allowed_packet' ),
		'openssl'           => function_exists( 'openssl_verify' ),
		'sodium'            => extension_loaded( 'sodium' ),
		'zlib'              => function_exists( 'gzopen' ),
		'procOpen'          => function_exists( 'proc_open' ),
		'openBasedir'       => (bool) ini_get( 'open_basedir' ),
		'fileMods'          => wp_is_file_mod_allowed( 'studio_host_probe' ),
		'filesystem'        => get_filesystem_method(),
		'appPasswords'      => wp_is_application_passwords_available_for_user( wp_get_current_user() ),
		// A private folder beside the site, on the same disk so that a rename into the site works.
		'privateFolder'     => @is_writable( $above ) && @stat( $above )['dev'] === @stat( WP_CONTENT_DIR )['dev'],
		'freeDisk'          => function_exists( 'disk_free_space' ) ? @disk_free_space( WP_CONTENT_DIR ) : null,
	);
}

function studio_probe_echo( $body ) {
	return array(
		'bytes'         => strlen( $body ),
		'sha256'        => hash( 'sha256', $body ),
		'authorization' => isset( $_SERVER['HTTP_AUTHORIZATION'] ) || isset( $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ),
	);
}

function studio_probe_wait( $seconds ) {
	$start = microtime( true );
	$end   = $start + min( 180, $seconds );
	@set_time_limit( 200 );
	while ( microtime( true ) < $end ) {
		usleep( 200000 );
	}
	return array( 'seconds' => round( microtime( true ) - $start, 1 ) );
}

function studio_probe_table( $name ) {
	global $wpdb;
	return $wpdb->prefix . 'studio_probe_' . $name;
}

function studio_probe_query( $sql ) {
	global $wpdb;
	$wpdb->suppress_errors( true );
	if ( false === $wpdb->query( $sql ) ) {
		throw new Exception( $wpdb->last_error );
	}
}

// Adds rows of about 1 KB for `seconds`, from the row the last request reached.
function studio_probe_import( $from, $total, $seconds ) {
	$table = studio_probe_table( 'new' );
	if ( 0 === $from ) {
		studio_probe_query( "DROP TABLE IF EXISTS $table" );
		studio_probe_query( "CREATE TABLE $table ( id bigint unsigned NOT NULL PRIMARY KEY, content longtext NOT NULL ) DEFAULT CHARSET=utf8mb4" );
	}
	$start   = microtime( true );
	$content = str_repeat( '<!-- wp:paragraph --><p>Text</p>', 32 );
	$row     = $from;
	while ( $row < $total && microtime( true ) - $start < $seconds ) {
		$values = array();
		for ( $i = 0; $i < 100 && $row < $total; $i++ ) {
			$values[] = '(' . ++$row . ",'$content')";
		}
		studio_probe_query( "INSERT INTO $table VALUES " . implode( ',', $values ) );
	}
	return array(
		'row'     => $row,
		'seconds' => round( microtime( true ) - $start, 2 ),
	);
}

// Swaps the imported table with another as a push would, then undoes it.
function studio_probe_swap() {
	global $wpdb;
	list( $new, $live, $old ) = array_map( 'studio_probe_table', array( 'new', 'live', 'old' ) );
	studio_probe_query( "DROP TABLE IF EXISTS $live, $old" );
	studio_probe_query( "CREATE TABLE $live LIKE $new" );
	$rows  = (int) $wpdb->get_var( "SELECT COUNT(*) FROM $new" );
	$start = microtime( true );
	studio_probe_query( "RENAME TABLE $live TO $old, $new TO $live" );
	$swapped = $rows === (int) $wpdb->get_var( "SELECT COUNT(*) FROM $live" );
	studio_probe_query( "RENAME TABLE $live TO $new, $old TO $live" );
	$undone = 0 === (int) $wpdb->get_var( "SELECT COUNT(*) FROM $live" );
	return array(
		'swapped' => $rows > 0 && $swapped,
		'undone'  => $undone,
		'ms'      => round( ( microtime( true ) - $start ) * 1000 ),
	);
}

// The collations a local site's export can carry.
function studio_probe_collations() {
	$table  = studio_probe_table( 'collation' );
	$result = array();
	foreach ( array( 'utf8mb4_unicode_ci', 'utf8mb4_unicode_520_ci', 'utf8mb4_0900_ai_ci' ) as $collation ) {
		try {
			studio_probe_query( "DROP TABLE IF EXISTS $table" );
			studio_probe_query( "CREATE TABLE $table ( a varchar(10) ) DEFAULT CHARSET=utf8mb4 COLLATE=$collation" );
			$result[ $collation ] = true;
		} catch ( Exception $error ) {
			$result[ $collation ] = false;
		}
	}
	studio_probe_query( "DROP TABLE IF EXISTS $table" );
	return $result;
}

function studio_probe_roots() {
	return array(
		'content' => WP_CONTENT_DIR,
		'plugins' => WP_PLUGIN_DIR,
		'themes'  => get_theme_root(),
		'uploads' => wp_upload_dir()['basedir'],
	);
}

function studio_probe_folder( $root ) {
	$folder = $root . '/studio-probe-' . bin2hex( random_bytes( 8 ) );
	if ( ! @mkdir( $folder, 0755 ) ) {
		throw new Exception( 'Could not create a folder.' );
	}
	return $folder;
}

// Replaces one folder with another in each place a push writes to, by renaming.
function studio_probe_files() {
	$results = array();
	foreach ( studio_probe_roots() as $name => $root ) {
		try {
			$live = studio_probe_folder( $root );
			$next = studio_probe_folder( $root );
			foreach ( range( 1, 50 ) as $i ) {
				if ( 10240 !== @file_put_contents( "$next/$i.txt", str_repeat( 'a', 10240 ) ) ) {
					throw new Exception( 'Could not write a file.' );
				}
			}
			$start = microtime( true );
			if ( ! @rename( $live, "$live-old" ) || ! @rename( $next, $live ) || ! is_file( "$live/50.txt" ) ) {
				throw new Exception( 'Could not rename a folder.' );
			}
			$results[ $name ] = array(
				'ok' => true,
				'ms' => round( ( microtime( true ) - $start ) * 1000 ),
			);
		} catch ( Exception $error ) {
			$results[ $name ] = array(
				'ok'    => false,
				'error' => $error->getMessage(),
			);
		}
	}
	return $results;
}

// A folder in wp-content that asks the web server not to serve it, for the runner to try to open.
function studio_probe_private() {
	$folder = studio_probe_folder( WP_CONTENT_DIR );
	file_put_contents( "$folder/.htaccess", "Require all denied\n" );
	file_put_contents( "$folder/data.txt", 'studio-host-probe' );
	return array( 'url' => content_url( basename( $folder ) . '/data.txt' ) );
}

// Whether the site can open its own home page, as a push would to undo itself when the page breaks.
function studio_probe_loopback() {
	$start    = microtime( true );
	$response = wp_remote_get( add_query_arg( 'studio-probe-loopback', time(), home_url( '/' ) ), array( 'timeout' => 15 ) );
	return array(
		'status' => is_wp_error( $response ) ? 0 : wp_remote_retrieve_response_code( $response ),
		'error'  => is_wp_error( $response ) ? $response->get_error_message() : '',
		'ms'     => round( ( microtime( true ) - $start ) * 1000 ),
	);
}

function studio_probe_cleanup() {
	global $wpdb;
	$wpdb->suppress_errors( true );
	foreach ( array( 'new', 'live', 'old', 'collation' ) as $name ) {
		$wpdb->query( 'DROP TABLE IF EXISTS ' . studio_probe_table( $name ) );
	}
	$left = 0;
	foreach ( studio_probe_roots() as $root ) {
		foreach ( is_dir( $root ) ? scandir( $root ) : array() as $name ) {
			$folder = "$root/$name";
			if ( ! preg_match( '/^studio-probe-[0-9a-f]{16}(-old)?$/', $name ) || is_link( $folder ) ) {
				continue;
			}
			// The test's folders hold only files.
			foreach ( array_diff( scandir( $folder ), array( '.', '..' ) ) as $file ) {
				@unlink( "$folder/$file" );
			}
			$left += @rmdir( $folder ) ? 0 : 1;
		}
	}
	return array( 'left' => $left );
}

function studio_probe_run( $action, $body ) {
	if ( 'echo' === $action ) {
		return studio_probe_echo( $body );
	}
	$input = json_decode( $body, true );
	switch ( $action ) {
		case 'wait':
			return studio_probe_wait( (float) $input['seconds'] );
		case 'import':
			return studio_probe_import( (int) $input['from'], min( 100000, (int) $input['total'] ), min( 20, (float) $input['seconds'] ) );
		case 'swap':
			return studio_probe_swap();
		case 'collations':
			return studio_probe_collations();
		case 'files':
			return studio_probe_files();
		case 'private':
			return studio_probe_private();
		case 'loopback':
			return studio_probe_loopback();
		case 'cleanup':
			return studio_probe_cleanup();
	}
	throw new Exception( 'Unknown action.' );
}

function studio_probe_send( $data, $status = 200 ) {
	while ( ob_get_level() ) {
		ob_end_clean();
	}
	status_header( $status );
	nocache_headers();
	header( 'Content-Type: application/json' );
	echo wp_json_encode( array( 'studioHostProbe' => $data ) );
	exit;
}

function studio_probe_handle( $action ) {
	ini_set( 'display_errors', '0' );
	ob_start();
	$body    = (string) file_get_contents( 'php://input' );
	$refusal = studio_probe_refusal( $body );
	if ( $refusal ) {
		studio_probe_send( array( 'refused' => $refusal ), 403 );
	}
	if ( 'download' === $action ) {
		$megabytes = min( 64, (int) json_decode( $body, true )['megabytes'] );
		while ( ob_get_level() ) {
			ob_end_clean();
		}
		nocache_headers();
		header( 'Content-Type: application/octet-stream' );
		for ( $i = 0; $i < $megabytes; $i++ ) {
			echo random_bytes( MB_IN_BYTES );
			flush();
		}
		exit;
	}
	try {
		studio_probe_send( studio_probe_run( $action, $body ) );
	} catch ( Exception $error ) {
		studio_probe_send( array( 'error' => $error->getMessage() ), 500 );
	}
}

// Through the home page, before the theme and most plugins load: some hosts block PHP files in plugin folders.
add_action(
	'plugins_loaded',
	function () {
		if ( isset( $_GET['studio-host-probe'] ) && 'POST' === ( $_SERVER['REQUEST_METHOD'] ?? '' ) ) {
			studio_probe_handle( sanitize_key( $_GET['studio-host-probe'] ) );
		}
	},
	0
);

// The same echo through the REST API, to compare the two ways in.
add_action(
	'rest_api_init',
	function () {
		register_rest_route(
			'studio-host-probe/v1',
			'/echo',
			array(
				'methods'             => 'POST',
				'permission_callback' => function ( $request ) {
					return ! studio_probe_refusal( $request->get_body() );
				},
				'callback'            => function ( $request ) {
					return array( 'studioHostProbe' => studio_probe_echo( $request->get_body() ) );
				},
			)
		);
	}
);

function studio_probe_page() {
	?>
	<div class="studio-host-test">
		<ol class="studio-host-test__stages">
			<li id="studio-host-test-stage-host" aria-current>1. Your host</li>
			<li id="studio-host-test-stage-test">2. Test</li>
			<li id="studio-host-test-stage-send">3. Send results</li>
		</ol>
		<div class="studio-host-test__card">
			<section id="studio-host-test-host">
				<h1 tabindex="-1">Test your web host</h1>
				<p class="studio-host-test__lead">Help us find out if WordPress Studio could copy and publish sites here. It takes about two minutes.</p>
				<form id="studio-host-test-form">
					<div class="studio-host-test__field">
						<label for="studio-host-test-name">Which web host and plan does this site use?</label>
						<input id="studio-host-test-name" placeholder="For example: Acme Hosting, Basic plan" required>
					</div>
					<button class="button button-primary button-hero">Start the test</button>
				</form>
				<p class="studio-host-test__note">Please use an empty test site. The test adds its own files and tables, then removes them. It leaves your pages, posts and settings alone.</p>
			</section>
			<section id="studio-host-test-test" hidden>
				<h1 tabindex="-1">Testing your host</h1>
				<p class="studio-host-test__lead">Keep this page open. There is nothing else to do for now.</p>
				<ol class="studio-host-test__steps" id="studio-host-test-steps"></ol>
			</section>
			<section id="studio-host-test-send" hidden>
				<h1 tabindex="-1">All done, thank you!</h1>
				<p class="studio-host-test__lead" id="studio-host-test-outcome"></p>
				<ol class="studio-host-test__actions">
					<li>
						<h2>Send us the results</h2>
						<p>Download the file, then send it to the person who invited you.</p>
						<a class="button button-primary button-hero" id="studio-host-test-download">Download results</a>
					</li>
					<li>
						<h2>Remove the plugin</h2>
						<p>Once you have the file, this site doesn't need the plugin anymore.</p>
						<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
							<input type="hidden" name="action" value="studio_probe_remove">
							<?php wp_nonce_field( 'studio_probe_remove' ); ?>
							<button class="button button-hero" id="studio-host-test-remove" disabled>Remove plugin</button>
						</form>
					</li>
				</ol>
				<h2>What we found</h2>
				<div id="studio-host-test-summary"></div>
				<details>
					<summary>What's in the file</summary>
					<p>The host you typed, this site's address, its server's versions, settings and limits, your browser's version, and these checks:</p>
					<table><tbody id="studio-host-test-details"></tbody></table>
				</details>
			</section>
		</div>
	</div>
	<?php
}

add_action(
	'admin_menu',
	function () {
		$page = add_management_page( 'WordPress Studio host test', 'WordPress Studio host test', 'manage_options', 'studio-host-probe', 'studio_probe_page' );
		add_action(
			"load-$page",
			function () {
				remove_all_actions( 'admin_notices' );
				remove_all_actions( 'all_admin_notices' );
				wp_enqueue_style( 'studio-host-test', plugins_url( 'host-test.css', __FILE__ ), array(), '0.2.0' );
				wp_enqueue_script( 'studio-host-test', plugins_url( 'host-test.js', __FILE__ ), array(), '0.2.0', true );
				$config = array(
					'env'    => studio_probe_env(),
					'home'   => home_url( '/' ),
					'plugin' => 'studio-host-probe',
					'token'  => studio_probe_token( get_current_user_id(), time() + HOUR_IN_SECONDS ),
				);
				wp_add_inline_script( 'studio-host-test', 'const studioHostTest = ' . wp_json_encode( $config, JSON_HEX_TAG ) . ';', 'before' );
			}
		);
	}
);

add_action(
	'admin_post_studio_probe_remove',
	function () {
		check_admin_referer( 'studio_probe_remove' );
		if ( ! current_user_can( 'delete_plugins' ) || ! current_user_can( 'activate_plugins' ) ) {
			wp_die( 'You need to be an administrator to remove plugins.' );
		}
		$plugin = plugin_basename( __FILE__ );
		deactivate_plugins( $plugin );
		// Without direct access to the files, WordPress would ask for a server password here.
		$deleted = 'direct' === get_filesystem_method() && wp_is_file_mod_allowed( 'studio_host_probe' ) && true === delete_plugins( array( $plugin ) );
		wp_safe_redirect( admin_url( $deleted ? 'plugins.php?deleted=1' : 'plugins.php?deactivate=true' ) );
		exit;
	}
);

// Opens the test once the plugin is activated, so that nobody has to look for it.
add_action(
	'activated_plugin',
	function ( $plugin ) {
		if ( plugin_basename( __FILE__ ) === $plugin && 'activate' === ( $_GET['action'] ?? '' ) && ! wp_doing_ajax() ) {
			wp_safe_redirect( admin_url( 'tools.php?page=studio-host-probe' ) );
			exit;
		}
	}
);

register_deactivation_hook( __FILE__, 'studio_probe_cleanup' );
