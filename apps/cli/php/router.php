<?php

/**
 * Router script for PHP's built-in web server.
 *
 *   php -S localhost:8888 router.php
 *
 * Mirrors the default WordPress .htaccess: existing files and directories
 * are served as-is, everything else is dispatched to index.php so that
 * WP::parse_request() can resolve it against the rewrite rules.
 */

// PHP <= 8.3's built-in server doesn't apply auto_prepend_file to the router
// script (PHP bug #64566; fixed in 8.4), so apply it ourselves.
$studio_auto_prepend = ini_get( 'auto_prepend_file' );
if ( $studio_auto_prepend && is_file( $studio_auto_prepend ) ) {
	require_once $studio_auto_prepend;
}

$root = realpath( $_SERVER['DOCUMENT_ROOT'] ?? '' ) ?: getcwd();
$path = rawurldecode( parse_url( $_SERVER['REQUEST_URI'], PHP_URL_PATH ) );
$file = $root . $path;

// phpMyAdmin ships outside the site root, so map the public URL prefix to the
// bundled directory explicitly instead of letting the built-in server resolve it.
$phpmyadmin_prefix = '/phpmyadmin';
$phpmyadmin_root   = getenv( 'STUDIO_PHPMYADMIN_PATH' ) ?: '';

if (
	$phpmyadmin_root
	&& ( $path === $phpmyadmin_prefix || str_starts_with( $path, $phpmyadmin_prefix . '/' ) )
) {
	if ( getenv( 'STUDIO_PHPMYADMIN_SUPPORTED' ) === '0' ) {
		http_response_code( 403 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		echo 'Studio’s phpMyAdmin supports SQLite only. Use a separate database client for external MySQL.';
		return true;
	}

	$real_phpmyadmin_root = realpath( $phpmyadmin_root );

	if ( $path === $phpmyadmin_prefix ) {
		header( 'Location: ' . $phpmyadmin_prefix . '/', true, 301 );
		return true;
	}

	if ( false === $real_phpmyadmin_root ) {
		http_response_code( 404 );
		return true;
	}

	$relative_path = substr( $path, strlen( $phpmyadmin_prefix ) );
	$candidate     = rtrim( $real_phpmyadmin_root, DIRECTORY_SEPARATOR ) . str_replace( '/', DIRECTORY_SEPARATOR, $relative_path );
	$target        = realpath( $candidate );
	$root_prefix   = rtrim( $real_phpmyadmin_root, DIRECTORY_SEPARATOR ) . DIRECTORY_SEPARATOR;

	if (
		false === $target
		|| ( $target !== $real_phpmyadmin_root && ! str_starts_with( $target, $root_prefix ) )
	) {
		http_response_code( 404 );
		return true;
	}

	$script_name = $path;
	if ( is_dir( $target ) ) {
		if ( ! str_ends_with( $path, '/' ) ) {
			header( 'Location: ' . $path . '/', true, 301 );
			return true;
		}

		$index = realpath( $target . DIRECTORY_SEPARATOR . 'index.php' );
		if ( false === $index || ! str_starts_with( $index, $root_prefix ) ) {
			http_response_code( 404 );
			return true;
		}

		$target      = $index;
		$script_name = rtrim( $path, '/' ) . '/index.php';
	}

	if ( 'php' === strtolower( pathinfo( $target, PATHINFO_EXTENSION ) ) ) {
		$_SERVER['SCRIPT_NAME']     = $script_name;
		$_SERVER['PHP_SELF']        = $script_name;
		$_SERVER['SCRIPT_FILENAME'] = $target;
		chdir( dirname( $target ) );
		require $target;
		return true;
	}

	$mime_types   = array(
		'css'   => 'text/css',
		'js'    => 'application/javascript',
		'json'  => 'application/json',
		'map'   => 'application/json',
		'png'   => 'image/png',
		'jpg'   => 'image/jpeg',
		'jpeg'  => 'image/jpeg',
		'gif'   => 'image/gif',
		'svg'   => 'image/svg+xml',
		'ico'   => 'image/x-icon',
		'woff'  => 'font/woff',
		'woff2' => 'font/woff2',
		'ttf'   => 'font/ttf',
		'eot'   => 'application/vnd.ms-fontobject',
	);
	$extension    = strtolower( pathinfo( $target, PATHINFO_EXTENSION ) );
	$content_type = $mime_types[ $extension ] ?? mime_content_type( $target );
	if ( $content_type ) {
		header( 'Content-Type: ' . $content_type );
	}
	header( 'Content-Length: ' . filesize( $target ) );
	readfile( $target );
	return true;
}

// Like WordPress's Apache and nginx setups, keep dotfiles (except .well-known)
// and the SQLite database directory private: the built-in server ignores
// .htaccess. Checking the requested path also covers symlinked plugin and
// theme directories, and case-insensitive filesystems.
$private_path = strtolower( preg_replace( '#[/\\\\]+#', '/', $path ) );
if ( preg_match( '#/\.(?!well-known(/|$))|^/wp-content/database(/|$)#', $private_path ) ) {
	http_response_code( 404 );
	return true;
}

// Resolve filesystem aliases before handing a file to PHP's static server.
// On Windows, realpath() keeps the 8.3 short names a junction's target holds and
// fails on names Windows trims (`database.`), so ask for the handle's final path.
$studio_final_path = static function ( string $file ) {
	return 'Windows' === PHP_OS_FAMILY ? @readlink( $file ) : realpath( $file );
};
$resolved_file     = $studio_final_path( $file );
if ( false !== $resolved_file ) {
	$resolved_path = strtolower( str_replace( '\\', '/', $resolved_file ) );
	$final_root    = $studio_final_path( $root ) ?: $root;
	$root_prefix   = rtrim( strtolower( str_replace( '\\', '/', $final_root ) ), '/' ) . '/';
	$relative_path = str_starts_with( $resolved_path, $root_prefix )
		? '/' . substr( $resolved_path, strlen( $root_prefix ) )
		: null;
	$database      = $studio_final_path( $root . '/wp-content/database' );
	$database_path = false !== $database ? strtolower( str_replace( '\\', '/', $database ) ) : false;

	if (
		( null !== $relative_path && preg_match( '#/\.(?!well-known(/|$))#', $relative_path ) )
		|| (
			false !== $database_path
			&& ( $resolved_path === $database_path || str_starts_with( $resolved_path, $database_path . '/' ) )
		)
	) {
		http_response_code( 404 );
		return true;
	}
}

// Existing file: require PHP scripts ourselves, serve static assets via the
// server. Returning false for PHP would run it as a second script, firing
// auto_prepend_file (runtime.php) twice and redeclaring its classes.
if ( '/' !== $path && is_file( $file ) ) {
	if ( 'php' !== strtolower( pathinfo( $file, PATHINFO_EXTENSION ) ) ) {
		return false;
	}

	$_SERVER['SCRIPT_NAME']     = $path;
	$_SERVER['PHP_SELF']        = $path;
	$_SERVER['SCRIPT_FILENAME'] = $file;
	chdir( dirname( $file ) );
	require $file;
	return true;
}

// Existing directory with an index.php: dispatch to that script.
if ( is_dir( $file ) && is_file( rtrim( $file, '/' ) . '/index.php' ) ) {
	$script                     = rtrim( $path, '/' ) . '/index.php';
	$_SERVER['SCRIPT_NAME']     = $script;
	$_SERVER['PHP_SELF']        = $script;
	$_SERVER['SCRIPT_FILENAME'] = $root . $script;
	require $root . $script;
	return true;
}

// A missing image size, such as one in content from WordPress.com, which makes sizes on request.
if ( str_starts_with( $path, '/wp-content/uploads/' ) ) {
	require_once __DIR__ . '/missing-image-size.php';
	if ( studio_serve_missing_image_size( $root, $path ) ) {
		return true;
	}
}

// Fall through to WordPress's front controller.
$_SERVER['SCRIPT_NAME']     = '/index.php';
$_SERVER['PHP_SELF']        = '/index.php';
$_SERVER['SCRIPT_FILENAME'] = $root . '/index.php';
require $root . '/index.php';
